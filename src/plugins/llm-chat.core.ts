/** How the AI chat view reaches a model. */
export const LLM_MODES = ['mock', 'ollama', 'openai'] as const

/** One supported AI chat backend. */
export type LlmMode = (typeof LLM_MODES)[number]

/** A message sent to a local model. */
export interface LlmTurn {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** A stored chat turn shown in the panel. */
export interface LlmChatMessage {
  role: 'user' | 'assistant'
  content: string
}

/** Per-mode connection settings kept in this browser. */
export interface LlmSettings {
  mode: LlmMode
  ollamaEndpoint: string
  ollamaModel: string
  openaiEndpoint: string
  openaiModel: string
}

/** HTTP request description for a local model call. */
export interface LlmRequest {
  url: string
  body: Record<string, unknown>
}

/** Default Ollama endpoint. */
export const DEFAULT_OLLAMA_ENDPOINT = 'http://127.0.0.1:11434'

/** Default Ollama model. */
export const DEFAULT_OLLAMA_MODEL = 'llama3.2'

/** Default OpenAI-compatible endpoint, matching LM Studio's local server. */
export const DEFAULT_OPENAI_ENDPOINT = 'http://127.0.0.1:1234/v1'

/** Default OpenAI-compatible model name. */
export const DEFAULT_OPENAI_MODEL = 'local-model'

/** Messages kept in browser storage and in the request context. */
export const MAX_STORED_MESSAGES = 40

/** Settings used before the user changes anything. */
export const DEFAULT_SETTINGS: LlmSettings = {
  mode: 'mock',
  ollamaEndpoint: DEFAULT_OLLAMA_ENDPOINT,
  ollamaModel: DEFAULT_OLLAMA_MODEL,
  openaiEndpoint: DEFAULT_OPENAI_ENDPOINT,
  openaiModel: DEFAULT_OPENAI_MODEL,
}

/**
 * Validate stored settings.
 *
 * Unknown or malformed values fall back field by field, so a stale storage
 * entry cannot stop the panel from opening.
 */
export function coerceSettings(value: unknown): LlmSettings {
  const record = asRecord(value)
  return {
    mode: isLlmMode(record?.['mode']) ? record['mode'] : DEFAULT_SETTINGS.mode,
    ollamaEndpoint: readText(record?.['ollamaEndpoint'], DEFAULT_SETTINGS.ollamaEndpoint),
    ollamaModel: readText(record?.['ollamaModel'], DEFAULT_SETTINGS.ollamaModel),
    openaiEndpoint: readText(record?.['openaiEndpoint'], DEFAULT_SETTINGS.openaiEndpoint),
    openaiModel: readText(record?.['openaiModel'], DEFAULT_SETTINGS.openaiModel),
  }
}

/** True when a value names a supported backend. */
export function isLlmMode(value: unknown): value is LlmMode {
  return typeof value === 'string' && (LLM_MODES as readonly string[]).includes(value)
}

/** The endpoint used by the current mode. */
export function endpointFor(settings: LlmSettings): string {
  return settings.mode === 'openai' ? settings.openaiEndpoint : settings.ollamaEndpoint
}

/** The model used by the current mode. */
export function modelFor(settings: LlmSettings): string {
  return settings.mode === 'openai' ? settings.openaiModel : settings.ollamaModel
}

/** Replace the endpoint of the current mode. */
export function withEndpoint(settings: LlmSettings, endpoint: string): LlmSettings {
  return settings.mode === 'openai'
    ? { ...settings, openaiEndpoint: endpoint }
    : { ...settings, ollamaEndpoint: endpoint }
}

/** Replace the model of the current mode. */
export function withModel(settings: LlmSettings, model: string): LlmSettings {
  return settings.mode === 'openai'
    ? { ...settings, openaiModel: model }
    : { ...settings, ollamaModel: model }
}

/** Restore the default endpoint and model for the current mode. */
export function withDefaults(settings: LlmSettings): LlmSettings {
  if (settings.mode === 'ollama') {
    return {
      ...settings,
      ollamaEndpoint: DEFAULT_OLLAMA_ENDPOINT,
      ollamaModel: DEFAULT_OLLAMA_MODEL,
    }
  }
  if (settings.mode === 'openai') {
    return {
      ...settings,
      openaiEndpoint: DEFAULT_OPENAI_ENDPOINT,
      openaiModel: DEFAULT_OPENAI_MODEL,
    }
  }
  return settings
}

/**
 * Build the HTTP request for one model call.
 *
 * Ollama and OpenAI-compatible servers differ in path and response body. The
 * endpoint accepts either a base URL or the full chat path.
 *
 * @throws when called in mock mode, which never reaches the network.
 */
export function requestFor(settings: LlmSettings, turns: readonly LlmTurn[]): LlmRequest {
  if (settings.mode === 'mock') {
    throw new Error('Mock 모드에서는 로컬 LLM 요청을 만들지 않습니다.')
  }
  if (settings.mode === 'ollama') {
    return {
      url: ollamaChatUrl(settings.ollamaEndpoint),
      body: {
        model: settings.ollamaModel.trim(),
        messages: turns,
        stream: false,
      },
    }
  }
  return {
    url: openAiChatUrl(settings.openaiEndpoint),
    body: {
      model: settings.openaiModel.trim(),
      messages: turns,
      stream: false,
    },
  }
}

/**
 * Read the assistant text from a local model response.
 *
 * @throws when the payload has no text or carries an error message.
 */
export function replyFrom(mode: LlmMode, payload: unknown): string {
  const record = asRecord(payload)
  if (mode === 'ollama') {
    const content = contentOf(asRecord(record?.['message'])?.['content'])
    if (content !== null) return content
    throw new Error(describeError(payload) ?? 'Ollama 응답에 message.content가 없습니다.')
  }
  if (mode === 'openai') {
    const choices = record?.['choices']
    const first = Array.isArray(choices) ? choices[0] : undefined
    const content = contentOf(asRecord(asRecord(first)?.['message'])?.['content'])
    if (content !== null) return content
    throw new Error(describeError(payload) ?? 'OpenAI 응답에 choices[0].message.content가 없습니다.')
  }
  throw new Error('Mock 모드에서는 응답 파서를 사용하지 않습니다.')
}

/**
 * Read an error message from a failed response.
 *
 * @param payload Parsed JSON body, when the server sent one.
 * @returns The server's message, or null when the body carries none.
 */
export function describeError(payload: unknown): string | null {
  const record = asRecord(payload)
  const error = record?.['error']
  if (typeof error === 'string' && error.trim().length > 0) return error.trim()
  const message = asRecord(error)?.['message']
  if (typeof message === 'string' && message.trim().length > 0) return message.trim()
  return null
}

/** Validate stored conversation turns, keeping only the most recent ones. */
export function parseHistory(value: unknown): LlmChatMessage[] {
  if (!Array.isArray(value)) return []
  const messages: LlmChatMessage[] = []
  for (const item of value) {
    const record = asRecord(item)
    const role = record?.['role']
    const content = record?.['content']
    if ((role === 'user' || role === 'assistant') && typeof content === 'string' && content.length > 0) {
      messages.push({ role, content })
    }
  }
  return messages.slice(-MAX_STORED_MESSAGES)
}

/**
 * Deterministic reply used when no local model is available.
 *
 * The same prompt always produces the same answer, which keeps manual testing
 * and recorded checks stable.
 */
export function mockReply(text: string): string {
  const prompt = text.trim()
  if (prompt.length === 0) return '메시지를 입력하면 Mock 응답을 보여드릴게요.'
  if (/(안녕|반가|hello|hi\b)/i.test(prompt)) {
    return '안녕하세요! 지금은 Mock 테스트 모드예요. 로컬 LLM을 연결하면 실제 모델과 대화할 수 있습니다.'
  }
  if (prompt.endsWith('?')) {
    return `"${prompt}"\n\nMock 모드의 예시 답변입니다. Ollama나 OpenAI 호환 모드로 바꾸면 로컬 모델이 직접 답합니다.`
  }
  const variant = hash(prompt) % 3
  if (variant === 0) {
    return `"${prompt}"에 대한 Mock 응답입니다. 설정에서 모드를 바꾸면 로컬 LLM의 실제 답변을 받을 수 있어요.`
  }
  if (variant === 1) {
    return `Mock 모드에서 "${prompt}"를 받았습니다. 지금은 정해진 예시 응답만 돌려줍니다.`
  }
  return `"${prompt}" — 로컬 모델 없이 동작하는 Mock 응답입니다. 연결 설정은 설정 목록에서 바꿀 수 있습니다.`
}

function ollamaChatUrl(endpoint: string): string {
  const base = trimTrailingSlashes(endpoint)
  if (base.endsWith('/api/chat')) return base
  if (base.endsWith('/api')) return `${base}/chat`
  return `${base}/api/chat`
}

function openAiChatUrl(endpoint: string): string {
  const base = trimTrailingSlashes(endpoint)
  if (base.endsWith('/chat/completions')) return base
  if (base.endsWith('/v1')) return `${base}/chat/completions`
  return `${base}/v1/chat/completions`
}

function trimTrailingSlashes(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

function readText(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
}

function contentOf(value: unknown): string | null {
  if (typeof value === 'string') return value.trim().length > 0 ? value : null
  if (!Array.isArray(value)) return null
  const text = value
    .map((part) => {
      const record = asRecord(part)
      return typeof record?.['text'] === 'string' ? record['text'] : ''
    })
    .join('')
  return text.trim().length > 0 ? text : null
}

function hash(value: string): number {
  let result = 0
  for (const character of value) {
    result = (result * 31 + (character.codePointAt(0) ?? 0)) % 1_000_000_007
  }
  return result
}
