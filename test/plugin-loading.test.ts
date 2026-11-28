import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { PLUGIN_PACKAGES } from '../src/plugins/catalog.ts'
import { builtinPluginNames, loadPlugin } from '../src/plugins/index.ts'
import { startTestApp, testConfig, TestClient } from './helpers.ts'

const TEST_DIR = fileURLToPath(new URL('.', import.meta.url))

test('built-in plugin names resolve to plugins', async () => {
  assert.deepEqual(builtinPluginNames().sort(), [
    'history-memory',
    'router-broadcast',
    'router-echo',
  ])
  const loaded = await loadPlugin('router-echo', testConfig(), TEST_DIR)
  assert.equal(loaded.plugin?.name, 'router-echo')
})

test('an unknown plugin name fails with the available catalog', async () => {
  await assert.rejects(
    loadPlugin('router-telepathy', testConfig(), TEST_DIR),
    /Unknown plugin "router-telepathy"[\s\S]*router-echo/,
  )
})

test('a plugin module from a path loads and drives the app', async (t) => {
  const app = await startTestApp(
    testConfig({ plugins: ['history-memory', './fixtures/router-shout.ts'] }),
    TEST_DIR,
  )
  t.after(() => app.close())

  const client = await TestClient.connect(app.server.url, {
    participant: 'participant-shout',
    name: '테스터',
  })
  t.after(() => client.close())

  const hello = await client.nextOf('hello')
  assert.equal(hello.router, 'shout')

  client.send({ type: 'send', text: 'hello' })
  await client.nextOf('message')
  const reply = await client.nextOf('message')
  assert.equal(reply.message.text, 'HELLO')
})

test('a module without a factory default export is rejected', async () => {
  await assert.rejects(
    loadPlugin('./fixtures/not-a-plugin.ts', testConfig(), TEST_DIR),
    /must default-export a factory/,
  )
})

test('every packaged server plugin is also a built-in', () => {
  const names = new Set(builtinPluginNames())
  for (const pkg of PLUGIN_PACKAGES) {
    if (!pkg.entry) continue
    assert.ok(names.has(pkg.name), `packaged plugin "${pkg.name}" has no built-in counterpart`)
  }
})

test('every packaged plugin declares a server or client entry', () => {
  for (const pkg of PLUGIN_PACKAGES) {
    assert.ok(pkg.entry ?? pkg.client, `packaged plugin "${pkg.name}" needs an entry or client`)
  }
})

test('a plugin without the router service fails boot', async () => {
  await assert.rejects(startTestApp(testConfig({ plugins: ['history-memory'] })), /Service "router"/)
})
