import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startTestApp, testConfig, TestClient } from './helpers.ts'

test('echo router: a sent message comes back as an Echo reply', async (t) => {
  const app = await startTestApp(testConfig())
  t.after(() => app.close())

  const client = await TestClient.connect(app.server.url, {
    participant: 'participant-echo-1',
    name: '테스터',
  })
  t.after(() => client.close())

  const hello = await client.nextOf('hello')
  assert.equal(hello.router, 'echo')
  assert.equal(hello.self.name, '테스터')
  assert.equal(hello.limits.maxTextLength, 40)
  assert.deepEqual(hello.history, [])

  client.send({ type: 'send', text: '안녕 EchoChat' })

  const own = await client.nextOf('message')
  assert.equal(own.kind, 'self')
  assert.equal(own.message.text, '안녕 EchoChat')
  assert.equal(own.message.author.name, '테스터')

  const echo = await client.nextOf('message')
  assert.equal(echo.kind, 'echo')
  assert.equal(echo.message.text, '안녕 EchoChat')
  assert.equal(echo.message.author.name, 'Echo')
  assert.equal(echo.message.author.kind, 'agent')
  assert.notEqual(echo.message.id, own.message.id)
})

test('reconnecting with the same participant id replays history', async (t) => {
  const app = await startTestApp(testConfig())
  t.after(() => app.close())

  const identity = { participant: 'participant-echo-2', name: '테스터' }
  const first = await TestClient.connect(app.server.url, identity)
  await first.nextOf('hello')
  first.send({ type: 'send', text: '기억해줘' })
  await first.nextOf('message')
  await first.nextOf('message')
  await first.close()

  const second = await TestClient.connect(app.server.url, identity)
  t.after(() => second.close())
  const hello = await second.nextOf('hello')

  assert.deepEqual(
    hello.history.map((entry) => [entry.kind, entry.message.text]),
    [
      ['self', '기억해줘'],
      ['echo', '기억해줘'],
    ],
  )
})

test('an empty message is rejected with a localizable error code', async (t) => {
  const app = await startTestApp(testConfig())
  t.after(() => app.close())

  const client = await TestClient.connect(app.server.url, {
    participant: 'participant-echo-3',
    name: '테스터',
  })
  t.after(() => client.close())
  await client.nextOf('hello')

  client.send({ type: 'send', text: '   ' })

  const error = await client.nextOf('error')
  assert.equal(error.code, 'message_rejected')
  assert.match(error.message, /빈 메시지/)
})

test('a message over the configured limit is rejected', async (t) => {
  const app = await startTestApp(testConfig({ messageMaxLength: 5 }))
  t.after(() => app.close())

  const client = await TestClient.connect(app.server.url, {
    participant: 'participant-echo-4',
    name: '테스터',
  })
  t.after(() => client.close())
  await client.nextOf('hello')

  client.send({ type: 'send', text: '123456' })

  const error = await client.nextOf('error')
  assert.equal(error.code, 'message_rejected')
  assert.match(error.message, /5자/)
})
