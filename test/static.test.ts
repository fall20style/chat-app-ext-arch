import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startTestApp, testConfig } from './helpers.ts'

test('serves the client shell at /', async (t) => {
  const app = await startTestApp(testConfig())
  t.after(() => app.close())

  const response = await fetch(app.server.url + '/')
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type') ?? '', /text\/html/)
  assert.match(await response.text(), /EchoChat/)
})

test('rejects path traversal outside the public directory', async (t) => {
  const app = await startTestApp(testConfig())
  t.after(() => app.close())

  const response = await fetch(app.server.url + '/..%2Fpackage.json')
  assert.equal(response.status, 403)
})

test('returns 404 for an unknown file', async (t) => {
  const app = await startTestApp(testConfig())
  t.after(() => app.close())

  const response = await fetch(app.server.url + '/missing.css')
  assert.equal(response.status, 404)
})
