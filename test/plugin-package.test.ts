import assert from 'node:assert/strict'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { strToU8, zipSync } from 'fflate'
import { loadPlugin } from '../src/plugins/index.ts'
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

async function makeTempDir(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'echochat-package-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

async function writeArchive(
  dir: string,
  manifest: unknown,
  files: Record<string, string>,
): Promise<string> {
  const entries: Record<string, Uint8Array> = {
    'plugin.json': strToU8(JSON.stringify(manifest)),
  }
  for (const [path, text] of Object.entries(files)) entries[path] = strToU8(text)
  const path = join(dir, 'router-package.zip')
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
    /does not contain its entry "missing\.mjs"/,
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
