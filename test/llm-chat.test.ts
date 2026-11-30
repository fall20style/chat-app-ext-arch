import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  coerceSettings,
  DEFAULT_OLLAMA_ENDPOINT,
  DEFAULT_OLLAMA_MODEL,
  DEFAULT_OPENAI_ENDPOINT,
  DEFAULT_OPENAI_MODEL,
  DEFAULT_SETTINGS,
  describeError,
  MAX_STORED_MESSAGES,
  mockReply,
  parseHistory,
  replyFrom,
  requestFor,
  withDefaults,
  withEndpoint,
  withModel,
} from '../src/plugins/llm-chat.core.ts'

test('stored settings fall back field by field', () => {
  assert.deepEqual(coerceSettings(undefined), DEFAULT_SETTINGS)
  assert.deepEqual(
    coerceSettings({
      mode: 'ollama',
      ollamaEndpoint: '  http://127.0.0.1:9999  ',
      ollamaModel: '',
      openaiEndpoint: 42,
      openaiModel: 'my-model',
    }),
    {
      mode: 'ollama',
      ollamaEndpoint: 'http://127.0.0.1:9999',
      ollamaModel: DEFAULT_OLLAMA_MODEL,
      openaiEndpoint: DEFAULT_OPENAI_ENDPOINT,
      openaiModel: 'my-model',
    },
  )
  assert.equal(coerceSettings({ mode: 'unknown' }).mode, 'mock')
})

test('the current mode endpoint and model are replaced in place', () => {
  const ollama = withModel(withEndpoint(DEFAULT_SETTINGS, 'http://local:1'), 'mistral')
  assert.equal(ollama.ollamaEndpoint, 'http://local:1')
  assert.equal(ollama.ollamaModel, 'mistral')

  const openai = withModel(
    withEndpoint({ ...DEFAULT_SETTINGS, mode: 'openai' }, 'http://local:2/v1'),
    'other',
  )
  assert.equal(openai.openaiEndpoint, 'http://local:2/v1')
  assert.equal(openai.openaiModel, 'other')
})

test('defaults restore only the current mode', () => {
  const custom = {
    ...DEFAULT_SETTINGS,
    mode: 'ollama' as const,
    ollamaEndpoint: 'http://custom:1',
    ollamaModel: 'custom',
    openaiEndpoint: 'http://custom:2/v1',
  }
  assert.deepEqual(withDefaults(custom), {
    ...custom,
    ollamaEndpoint: DEFAULT_OLLAMA_ENDPOINT,
    ollamaModel: DEFAULT_OLLAMA_MODEL,
  })
  assert.deepEqual(withDefaults({ ...custom, mode: 'mock' }), { ...custom, mode: 'mock' })
})

test('Ollama requests accept a base URL, /api, or the full chat path', () => {
  const turns = [{ role: 'user' as const, content: 'hello' }]
  const base = requestFor({ ...DEFAULT_SETTINGS, mode: 'ollama' }, turns)
  assert.equal(base.url, 'http://127.0.0.1:11434/api/chat')
  assert.deepEqual(base.body, { model: DEFAULT_OLLAMA_MODEL, messages: turns, stream: false })

  const api = requestFor(
    { ...DEFAULT_SETTINGS, mode: 'ollama', ollamaEndpoint: 'http://local:11434/api/' },
    turns,
  )
  assert.equal(api.url, 'http://local:11434/api/chat')

  const full = requestFor(
    { ...DEFAULT_SETTINGS, mode: 'ollama', ollamaEndpoint: 'http://local:11434/api/chat' },
    turns,
  )
  assert.equal(full.url, 'http://local:11434/api/chat')
})

test('OpenAI-compatible requests normalize to /v1/chat/completions', () => {
  const turns = [{ role: 'user' as const, content: 'hello' }]
  const base = requestFor({ ...DEFAULT_SETTINGS, mode: 'openai' }, turns)
  assert.equal(base.url, 'http://127.0.0.1:1234/v1/chat/completions')
  assert.deepEqual(base.body, { model: DEFAULT_OPENAI_MODEL, messages: turns, stream: false })

  const host = requestFor(
    { ...DEFAULT_SETTINGS, mode: 'openai', openaiEndpoint: 'http://local:1234' },
    turns,
  )
  assert.equal(host.url, 'http://local:1234/v1/chat/completions')

  const full = requestFor(
    {
      ...DEFAULT_SETTINGS,
      mode: 'openai',
      openaiEndpoint: 'http://local:1234/v1/chat/completions',
    },
    turns,
  )
  assert.equal(full.url, 'http://local:1234/v1/chat/completions')
})

test('mock mode never builds a network request', () => {
  assert.throws(() => requestFor(DEFAULT_SETTINGS, []), /Mock 모드/)
})

test('assistant text is read from both response formats', () => {
  assert.equal(replyFrom('ollama', { message: { content: '안녕하세요' } }), '안녕하세요')
  assert.equal(replyFrom('openai', { choices: [{ message: { content: 'hello' } }] }), 'hello')
  assert.equal(
    replyFrom('openai', {
      choices: [{ message: { content: [{ type: 'text', text: 'a' }, { text: 'b' }] } }],
    }),
    'ab',
  )
})

test('missing content and server errors surface readable messages', () => {
  assert.throws(() => replyFrom('ollama', { error: 'model not found' }), /model not found/)
  assert.throws(() => replyFrom('ollama', {}), /message\.content/)
  assert.throws(() => replyFrom('openai', { choices: [] }), /choices\[0\]/)
  assert.throws(() => replyFrom('mock', {}), /Mock 모드/)
  assert.equal(describeError({ error: 'plain' }), 'plain')
  assert.equal(describeError({ error: { message: 'nested' } }), 'nested')
  assert.equal(describeError({}), null)
})

test('stored history keeps only valid user and assistant turns', () => {
  assert.deepEqual(
    parseHistory([
      { role: 'user', content: 'a' },
      { role: 'system', content: 'ignored' },
      { role: 'assistant', content: '' },
      { role: 'assistant', content: 'b' },
      'nope',
    ]),
    [
      { role: 'user', content: 'a' },
      { role: 'assistant', content: 'b' },
    ],
  )
  assert.deepEqual(parseHistory('nope'), [])

  const many = Array.from({ length: MAX_STORED_MESSAGES + 5 }, (_, index) => ({
    role: 'user' as const,
    content: `m${index}`,
  }))
  const kept = parseHistory(many)
  assert.equal(kept.length, MAX_STORED_MESSAGES)
  assert.equal(kept[0]?.content, 'm5')
})

test('mock replies are deterministic and describe the fallback', () => {
  assert.match(mockReply('안녕'), /Mock/)
  assert.match(mockReply('질문?'), /Mock/)
  assert.equal(mockReply('같은 입력'), mockReply('같은 입력'))
  assert.equal(mockReply('   '), '메시지를 입력하면 Mock 응답을 보여드릴게요.')
})
