import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { strToU8, zipSync } from 'fflate'
import { loadPlugin } from '../src/plugins/index.ts'
import { clientAssetsOf, discoverClientPackages } from '../src/plugins/package.ts'
import { startTestApp, testConfig, TestClient } from './helpers.ts'

const PLUGIN_SOURCE = `
const BOT = { id: 'package-bot', name: 'PackageBot', kind: 'agent' }

export default function createPlugin() {
  return {
    name: 'router-package',
    apply(context) {
      context.provide('router', {
        name: 'package',
        route({ message, sender }) {
          return [
            {
              to: sender.id,
              kind: 'echo',
              message: {
                id: 'package-' + message.id,
                author: BOT,
                text: message.text + '!',
                sentAt: new Date().toISOString(),
              },
            },
          ]
        },
      })
    },
  }
}
`

const VALID_MANIFEST = {
  name: 'router-package',
  version: '0.1.0',
  description: 'test package',
  entry: 'plugin.mjs',
  apiVersion: 1,
}

const CLIENT_MANIFEST = {
  name: 'friends-package',
  version: '0.1.0',
  description: 'client-only package',
  client: 'client.mjs',
  styles: ['client.css'],
  apiVersion: 1,
}

const CLIENT_FILES = {
  'client.mjs': 'export default function install() {}\n',
  'client.css': '.friends { display: flex; }\n',
}

async function makeTempDir(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'echochat-package-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

async function writeArchive(
  dir: string,
  manifest: unknown,
  files: Record<string, string>,
  fileName = 'router-package.zip',
): Promise<string> {
  const entries: Record<string, Uint8Array> = {
    'plugin.json': strToU8(JSON.stringify(manifest)),
  }
  for (const [path, text] of Object.entries(files)) entries[path] = strToU8(text)
  const path = join(dir, fileName)
  await writeFile(path, zipSync(entries))
  return path
}

test('a packaged plugin loads from its zip and drives the app', async (t) => {
  const dir = await makeTempDir(t)
  await writeArchive(dir, VALID_MANIFEST, { 'plugin.mjs': PLUGIN_SOURCE })

  const app = await startTestApp(testConfig({ plugins: ['history-memory', './router-package.zip'] }), dir)
  const client = await TestClient.connect(app.server.url, {
    participant: 'participant-package',
    name: '테스터',
  })
  t.after(async () => {
    await client.close()
    await app.close()
  })

  const hello = await client.nextOf('hello')
  assert.equal(hello.router, 'package')

  client.send({ type: 'send', text: 'zip' })
  const own = await client.nextOf('message')
  assert.equal(own.kind, 'self')
  const reply = await client.nextOf('message')
  assert.equal(reply.kind, 'echo')
  assert.equal(reply.message.text, 'zip!')

  const extracted = await readFile(
    join(dir, '.echochat', 'plugins', 'router-package@0.1.0', 'plugin.mjs'),
    'utf8',
  )
  assert.match(extracted, /router-package/)
})

test('a client-only package loads without a server plugin', async (t) => {
  const dir = await makeTempDir(t)
  await writeArchive(dir, CLIENT_MANIFEST, CLIENT_FILES, 'friends-package.zip')

  const loaded = await loadPlugin('./friends-package.zip', testConfig(), dir)
  assert.equal(loaded.plugin, undefined)
  assert.equal(loaded.package?.manifest.client, 'client.mjs')
  assert.deepEqual(loaded.package?.manifest.styles, ['client.css'])
  assert.deepEqual(clientAssetsOf([loaded]), [
    {
      name: 'friends-package',
      version: '0.1.0',
      description: 'client-only package',
      directory: join(dir, '.echochat', 'plugins', 'friends-package@0.1.0'),
      entry: 'client.mjs',
      styles: ['client.css'],
      kind: 'panel',
      enabled: true,
    },
  ])
})

test('a client package declares the view kind it contributes', async (t) => {
  const dir = await makeTempDir(t)
  await writeArchive(dir, { ...CLIENT_MANIFEST, kind: 'view' }, CLIENT_FILES, 'view-package.zip')

  const loaded = await loadPlugin('./view-package.zip', testConfig(), dir)
  assert.equal(loaded.package?.manifest.kind, 'view')
  assert.equal(clientAssetsOf([loaded])[0]?.kind, 'view')
})

test('an unknown client kind is rejected', async (t) => {
  const dir = await makeTempDir(t)
  await writeArchive(dir, { ...CLIENT_MANIFEST, kind: 'window' }, CLIENT_FILES, 'bad-kind.zip')

  await assert.rejects(
    loadPlugin('./bad-kind.zip', testConfig(), dir),
    /"kind" must be "view" or "panel"/,
  )
})

test('the server advertises and serves a client plugin package', async (t) => {
  const dir = await makeTempDir(t)
  await writeArchive(dir, CLIENT_MANIFEST, CLIENT_FILES, 'friends-package.zip')

  const app = await startTestApp(
    testConfig({
      plugins: ['history-memory', 'router-echo', './friends-package.zip'],
    }),
    dir,
  )
  t.after(() => app.close())

  const indexResponse = await fetch(app.server.url + '/plugins/index.json')
  assert.equal(indexResponse.status, 200)
  assert.deepEqual(await indexResponse.json(), [
    {
      name: 'friends-package',
      version: '0.1.0',
      description: 'client-only package',
      module: '/plugins/friends-package@0.1.0/client.mjs',
      styles: ['/plugins/friends-package@0.1.0/client.css'],
      kind: 'panel',
      enabled: true,
    },
  ])

  const moduleResponse = await fetch(app.server.url + '/plugins/friends-package@0.1.0/client.mjs')
  assert.equal(moduleResponse.status, 200)
  assert.match(moduleResponse.headers.get('content-type') ?? '', /text\/javascript/)
  assert.match(await moduleResponse.text(), /export default/)

  const styleResponse = await fetch(app.server.url + '/plugins/friends-package@0.1.0/client.css')
  assert.equal(styleResponse.status, 200)
  assert.match(styleResponse.headers.get('content-type') ?? '', /text\/css/)

  const traversal = await fetch(
    app.server.url + '/plugins/friends-package@0.1.0/..%2F..%2Fpackage.json',
  )
  assert.equal(traversal.status, 403)

  const unknown = await fetch(app.server.url + '/plugins/unknown@1.0.0/client.mjs')
  assert.equal(unknown.status, 404)
})

test('the catalog discovers client packages and reports broken archives', async (t) => {
  const dir = await makeTempDir(t)
  const catalog = join(dir, 'plugins_repo')
  await mkdir(catalog, { recursive: true })
  await writeArchive(catalog, CLIENT_MANIFEST, CLIENT_FILES, 'friends-package.zip')
  await writeArchive(catalog, VALID_MANIFEST, { 'plugin.mjs': PLUGIN_SOURCE }, 'router-package.zip')
  await writeFile(join(catalog, 'broken.zip'), 'not a zip')

  const discovery = await discoverClientPackages(catalog, dir)
  assert.deepEqual(discovery.assets, [
    {
      name: 'friends-package',
      version: '0.1.0',
      description: 'client-only package',
      directory: join(dir, '.echochat', 'plugins', 'friends-package@0.1.0'),
      entry: 'client.mjs',
      styles: ['client.css'],
      kind: 'panel',
      enabled: false,
    },
  ])
  assert.equal(discovery.warnings.length, 1)
  assert.match(discovery.warnings[0] ?? '', /broken\.zip/)
  await assert.rejects(
    access(join(dir, '.echochat', 'plugins', 'router-package@0.1.0', 'plugin.mjs')),
  )
})

test('the catalog adds unconfigured views while configured views stay enabled', async (t) => {
  const dir = await makeTempDir(t)
  const catalog = join(dir, 'plugins_repo')
  await mkdir(catalog, { recursive: true })
  await writeArchive(dir, CLIENT_MANIFEST, CLIENT_FILES, 'friends-package.zip')
  await writeArchive(catalog, CLIENT_MANIFEST, CLIENT_FILES, 'friends-package.zip')
  await writeArchive(
    catalog,
    { ...CLIENT_MANIFEST, name: 'notes-package', description: 'notes view' },
    CLIENT_FILES,
    'notes-package.zip',
  )

  const app = await startTestApp(
    testConfig({
      plugins: ['history-memory', 'router-echo', './friends-package.zip'],
      pluginCatalog: 'plugins_repo',
    }),
    dir,
  )
  t.after(() => app.close())

  const response = await fetch(app.server.url + '/plugins/index.json')
  const entries = (await response.json()) as Array<{ name: string; enabled: boolean }>
  assert.deepEqual(
    entries.map((entry) => [entry.name, entry.enabled]),
    [
      ['friends-package', true],
      ['notes-package', false],
    ],
  )

  const notes = await fetch(app.server.url + '/plugins/notes-package@0.1.0/client.mjs')
  assert.equal(notes.status, 200)
})

test('a missing catalog directory yields no packages', async (t) => {
  const dir = await makeTempDir(t)
  assert.deepEqual(await discoverClientPackages(join(dir, 'missing'), dir), {
    assets: [],
    warnings: [],
  })
})

test('an archive without plugin.json is rejected', async (t) => {
  const dir = await makeTempDir(t)
  await writeFile(join(dir, 'router-package.zip'), zipSync({ 'plugin.mjs': strToU8(PLUGIN_SOURCE) }))

  await assert.rejects(
    loadPlugin('./router-package.zip', testConfig(), dir),
    /missing plugin\.json/,
  )
})

test('an archive targeting another API version is rejected', async (t) => {
  const dir = await makeTempDir(t)
  await writeArchive(dir, { ...VALID_MANIFEST, apiVersion: 2 }, { 'plugin.mjs': PLUGIN_SOURCE })

  await assert.rejects(
    loadPlugin('./router-package.zip', testConfig(), dir),
    /apiVersion 2; this build supports 1/,
  )
})

test('an archive whose manifest points at a missing entry is rejected', async (t) => {
  const dir = await makeTempDir(t)
  await writeArchive(dir, { ...VALID_MANIFEST, entry: 'missing.mjs' }, { 'plugin.mjs': PLUGIN_SOURCE })

  await assert.rejects(
    loadPlugin('./router-package.zip', testConfig(), dir),
    /does not contain "missing\.mjs"/,
  )
})

test('an archive missing a declared client file is rejected', async (t) => {
  const dir = await makeTempDir(t)
  await writeArchive(
    dir,
    { ...CLIENT_MANIFEST, client: 'missing.mjs' },
    CLIENT_FILES,
    'friends-package.zip',
  )

  await assert.rejects(
    loadPlugin('./friends-package.zip', testConfig(), dir),
    /does not contain "missing\.mjs"/,
  )
})

test('an archive missing a declared stylesheet is rejected', async (t) => {
  const dir = await makeTempDir(t)
  await writeArchive(
    dir,
    { ...CLIENT_MANIFEST, styles: ['missing.css'] },
    CLIENT_FILES,
    'friends-package.zip',
  )

  await assert.rejects(
    loadPlugin('./friends-package.zip', testConfig(), dir),
    /does not contain "missing\.css"/,
  )
})

test('a manifest without a server or client entry is rejected', async (t) => {
  const dir = await makeTempDir(t)
  await writeArchive(
    dir,
    { name: 'empty-package', version: '0.1.0', apiVersion: 1 },
    { 'README.md': '# empty' },
  )

  await assert.rejects(
    loadPlugin('./router-package.zip', testConfig(), dir),
    /must declare "entry", "client", or both/,
  )
})

test('an archive with a path traversal entry is rejected before writing', async (t) => {
  const dir = await makeTempDir(t)
  await writeArchive(dir, VALID_MANIFEST, {
    'plugin.mjs': PLUGIN_SOURCE,
    '../escape.mjs': 'export default 1',
  })

  await assert.rejects(loadPlugin('./router-package.zip', testConfig(), dir), /unsafe entry: \.\.\/escape\.mjs/)
  await assert.rejects(access(join(dir, 'escape.mjs')))
})

test('a corrupted archive is rejected with a readable error', async (t) => {
  const dir = await makeTempDir(t)
  await writeFile(join(dir, 'router-package.zip'), 'not a zip')

  await assert.rejects(
    loadPlugin('./router-package.zip', testConfig(), dir),
    /not a readable zip archive/,
  )
})
