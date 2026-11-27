import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseClientFrame, ProtocolError } from '../src/core/protocol.ts'

const limits = { maxTextLength: 10 }

test('a valid send frame is accepted and trimmed', () => {
  assert.deepEqual(parseClientFrame('{"type":"send","text":"  hi  "}', limits), {
    type: 'send',
    text: 'hi',
  })
})

test('malformed JSON is rejected', () => {
  assert.throws(
    () => parseClientFrame('not json', limits),
    (error: unknown) => error instanceof ProtocolError && error.code === 'invalid_frame',
  )
})

test('unknown frame types are rejected', () => {
  assert.throws(
    () => parseClientFrame('{"type":"delete"}', limits),
    /지원하지 않는 요청입니다: delete/,
  )
})

test('empty and whitespace-only text is rejected', () => {
  for (const text of ['', '   ']) {
    assert.throws(
      () => parseClientFrame(JSON.stringify({ type: 'send', text }), limits),
      (error: unknown) => error instanceof ProtocolError && error.code === 'message_rejected',
    )
  }
})

test('text longer than the configured limit is rejected', () => {
  assert.throws(
    () => parseClientFrame(JSON.stringify({ type: 'send', text: 'a'.repeat(11) }), limits),
    /10자까지/,
  )
})

test('non-string text is rejected', () => {
  assert.throws(
    () => parseClientFrame('{"type":"send","text":42}', limits),
    (error: unknown) => error instanceof ProtocolError && error.code === 'message_rejected',
  )
})
