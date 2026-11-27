import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startTestApp, testConfig, TestClient } from './helpers.ts'

const broadcastConfig = testConfig({ plugins: ['history-memory', 'router-broadcast'] })

test('broadcast router: other participants receive the message and the sender gets one copy', async (t) => {
  const app = await startTestApp(broadcastConfig)
  t.after(() => app.close())

  const alice = await TestClient.connect(app.server.url, { participant: 'alice-0001', name: '앨리스' })
  t.after(() => alice.close())
  await alice.nextOf('hello')

  const bob = await TestClient.connect(app.server.url, { participant: 'bob-000001', name: '밥' })
  t.after(() => bob.close())
  const bobHello = await bob.nextOf('hello')

  assert.equal(bobHello.router, 'broadcast')
  assert.deepEqual(
    bobHello.members.map((member) => member.name).sort(),
    ['밥', '앨리스'].sort(),
  )

  let aliceMembers = await alice.nextOf('members')
  while (aliceMembers.members.length < 2) aliceMembers = await alice.nextOf('members')
  assert.equal(aliceMembers.members.length, 2)

  bob.send({ type: 'send', text: '모두 안녕' })

  const bobOwn = await bob.nextOf('message')
  assert.equal(bobOwn.kind, 'self')

  const aliceIncoming = await alice.nextOf('message')
  assert.equal(aliceIncoming.kind, 'broadcast')
  assert.equal(aliceIncoming.message.text, '모두 안녕')
  assert.equal(aliceIncoming.message.author.name, '밥')

  // The sender receives exactly one copy of their own message.
  await assert.rejects(bob.nextOf('message', 250))
})

test('swapping router-echo for router-broadcast changes delivery without touching the server', async (t) => {
  const app = await startTestApp(testConfig())
  t.after(() => app.close())

  const alice = await TestClient.connect(app.server.url, { participant: 'alice-0002', name: '앨리스' })
  t.after(() => alice.close())
  await alice.nextOf('hello')

  const bob = await TestClient.connect(app.server.url, { participant: 'bob-000002', name: '밥' })
  t.after(() => bob.close())
  await bob.nextOf('hello')

  alice.send({ type: 'send', text: '혼잣말' })
  const own = await alice.nextOf('message')
  assert.equal(own.kind, 'self')
  const echo = await alice.nextOf('message')
  assert.equal(echo.kind, 'echo')

  // With the echo router, Bob is not addressed at all.
  await assert.rejects(bob.nextOf('message', 250))
})

test('history replays only what a participant actually received', async (t) => {
  const app = await startTestApp(broadcastConfig)
  t.after(() => app.close())

  const alice = await TestClient.connect(app.server.url, { participant: 'alice-0003', name: '앨리스' })
  await alice.nextOf('hello')
  const bob = await TestClient.connect(app.server.url, { participant: 'bob-000003', name: '밥' })
  await bob.nextOf('hello')
  t.after(() => bob.close())

  bob.send({ type: 'send', text: '밥의 말' })
  await bob.nextOf('message')
  await alice.nextOf('message')
  await alice.close()

  const aliceAgain = await TestClient.connect(app.server.url, {
    participant: 'alice-0003',
    name: '앨리스',
  })
  t.after(() => aliceAgain.close())
  const hello = await aliceAgain.nextOf('hello')

  assert.deepEqual(
    hello.history.map((entry) => [entry.kind, entry.message.text]),
    [['broadcast', '밥의 말']],
  )
})
