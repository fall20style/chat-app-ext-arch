import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { strFromU8, unzipSync } from 'fflate'
import { buildPluginZip } from '../scripts/plugin-builder.ts'
import { parsePluginConfig, readPluginConfig } from '../scripts/plugin-config.ts'
import { loadPlugin } from '../src/plugins/index.ts'
import { clientAssetsOf } from '../src/plugins/package.ts'
import { testConfig } from './helpers.ts'

const EXAMPLE_DIR = fileURLToPath(new URL('../examples/hello-panel/', import.meta.url))

async function makeTempDir(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'echochat-plugin-build-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

function entry(files: Record<string, Uint8Array>, name: string): Uint8Array {
  const bytes = files[name]
  assert.ok(bytes, `archive is missing ${name}`)
  return bytes
}

test('the example plugin config resolves its entries inside the plugin directory', async () => {
  const config = await readPluginConfig(EXAMPLE_DIR)

  assert.equal(config.name, 'hello-panel')
  assert.equal(config.version, '0.1.0')
  assert.equal(config.kind, 'panel')
  assert.equal(config.client, join(config.directory, 'src', 'client.ts'))
  assert.deepEqual(config.styles, [join(config.directory, 'src', 'client.css')])
  assert.equal(config.outDir, join(config.directory, 'dist'))
  assert.equal(config.server, undefined)
})

test('plugin config validation rejects malformed and unsafe fields', () => {
  const dir = join(tmpdir(), 'echochat-plugin-config')
  const valid = {
    name: 'hello-panel',
    version: '0.1.0',
    description: 'example',
    client: 'src/client.ts',
  }

  assert.throws(
    () => parsePluginConfig({ ...valid, unknown: true }, dir),
    /unknown key "unknown"/,
  )
  assert.throws(
    () => parsePluginConfig({ ...valid, name: 'Hello Panel' }, dir),
    /"name" must match/,
  )
  assert.throws(
    () => parsePluginConfig({ ...valid, version: '1.0' }, dir),
    /"version" must look like 1\.2\.3/,
  )
  assert.throws(
    () => parsePluginConfig({ ...valid, description: '   ' }, dir),
    /"description" must be a non-empty string/,
  )
  assert.throws(
    () => parsePluginConfig({ name: 'hello-panel', version: '0.1.0', description: 'x' }, dir),
    /must declare "server", "client", or both/,
  )
  assert.throws(
    () => parsePluginConfig({ ...valid, kind: 'view', client: undefined, server: 'src/server.ts' }, dir),
    /"kind" requires a "client" entry/,
  )
  assert.throws(
    () =>
      parsePluginConfig(
        { ...valid, client: undefined, server: 'src/server.ts', styles: ['src/a.css'] },
        dir,
      ),
    /"styles" requires a "client" entry/,
  )
  assert.throws(
    () => parsePluginConfig({ ...valid, client: '/etc/passwd' }, dir),
    /"client" must be relative to the plugin directory/,
  )
  assert.throws(
    () => parsePluginConfig({ ...valid, client: '../outside.ts' }, dir),
    /"client" must stay inside the plugin directory/,
  )
  assert.throws(
    () => parsePluginConfig({ ...valid, styles: ['src/a.txt'] }, dir),
    /"styles\[0\]" must be a \.css path/,
  )
})

test('the example plugin builds into a loadable client package', async (t) => {
  const dir = await makeTempDir(t)
  const config = await readPluginConfig(EXAMPLE_DIR)

  const built = await buildPluginZip(
    {
      name: config.name,
      version: config.version,
      description: config.description,
      ...(config.kind === undefined ? {} : { kind: config.kind }),
      ...(config.server === undefined ? {} : { server: config.server }),
      ...(config.client === undefined ? {} : { client: config.client }),
      styles: config.styles,
    },
    { workDir: join(dir, 'work'), outDir: join(dir, 'out') },
  )

  assert.equal(built.fileName, 'hello-panel-0.1.0.zip')
  assert.equal(built.hasClient, true)
  assert.equal(built.hasServer, false)
  assert.equal(built.kind, 'panel')

  const archive = unzipSync(
    new Uint8Array(await readFile(join(dir, 'out', built.fileName))),
  )
  assert.deepEqual(Object.keys(archive).sort(), [
    'README.md',
    'client.css',
    'client.mjs',
    'package.json',
    'plugin.json',
  ])

  const manifest = JSON.parse(strFromU8(entry(archive, 'plugin.json'))) as Record<string, unknown>
  assert.equal(manifest['name'], 'hello-panel')
  assert.equal(manifest['kind'], 'panel')
  assert.equal(manifest['apiVersion'], 1)
  assert.equal(manifest['client'], 'client.mjs')
  assert.deepEqual(manifest['styles'], ['client.css'])

  const client = strFromU8(entry(archive, 'client.mjs'))
  assert.match(client, /function installHelloPanel/)
  assert.match(client, /as default/)
  assert.doesNotMatch(client, /core\/client-plugin/)

  const loaded = await loadPlugin(join(dir, 'out', built.fileName), testConfig(), dir)
  assert.equal(loaded.plugin, undefined)
  assert.equal(loaded.package?.manifest.kind, 'panel')
  assert.deepEqual(clientAssetsOf([loaded]).map((asset) => [asset.name, asset.kind]), [
    ['hello-panel', 'panel'],
  ])

  const asset = clientAssetsOf([loaded])[0]
  assert.ok(asset)
  const module = (await import(pathToFileURL(join(asset.directory, asset.entry)).href)) as {
    default?: unknown
  }
  assert.equal(typeof module.default, 'function')
})
