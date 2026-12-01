import type { ChatClientApi } from '../core/client-plugin.ts'
import {
  coerceSettings,
  describeError,
  endpointFor,
  isLlmMode,
  LLM_MODES,
  MAX_STORED_MESSAGES,
  mockReply,
  modelFor,
  parseHistory,
  replyFrom,
  requestFor,
  withDefaults,
  withEndpoint,
  withModel,
  type LlmChatMessage,
  type LlmMode,
  type LlmSettings,
  type LlmTurn,
} from './llm-chat.core.ts'

const SETTINGS_KEY = 'echochat.llm-chat.settings'
const HISTORY_KEY = 'echochat.llm-chat.history'
const REQUEST_TIMEOUT_MS = 60_000
const MOCK_DELAY_MS = 450
const MAX_CONTEXT_MESSAGES = 20
const MAX_PROMPT_HEIGHT = 96
const SYSTEM_PROMPT =
  'You are a concise assistant inside EchoChat. Answer in Korean unless the user writes in another language.'

const MODE_LABELS: Record<LlmMode, string> = {
  mock: 'Mock 테스트',
  ollama: 'Ollama',
  openai: 'OpenAI 호환',
}

const MOCK_HINT = '로컬 LLM 없이 정해진 예시 응답으로 동작합니다.'

interface ChatMessage extends LlmChatMessage {
  error?: boolean
  pending?: boolean
}

/**
 * AI chat view.
 *
 * Client-only plugin: it fills the main chat area. The view can call a local
 * Ollama server or an OpenAI-compatible server directly from the browser, and
 * falls back to a deterministic Mock mode when no model is available. It is
 * interchangeable with the default EchoChat view because only one chat view
 * mounts at a time.
 */
export default function installLlmChat(api: ChatClientApi): void {
  api.mountView({
    id: 'llm-chat',
    render(body) {
      body.classList.add('llm-chat-host')

      let settings = loadSettings()
      let messages: ChatMessage[] = loadHistory()
      let busy = false
      let disposed = false
      let mockTimer: number | undefined
      let resolveMock: (() => void) | undefined
      let controller: AbortController | undefined

      const root = document.createElement('div')
      root.className = 'llm-chat'

      const settingsPanel = document.createElement('div')
      settingsPanel.className = 'llm-chat__settings'

      const modeLabel = field('모드')
      const modeSelect = document.createElement('select')
      modeSelect.className = 'llm-chat__select'
      modeSelect.setAttribute('aria-label', 'AI 백엔드')
      for (const mode of LLM_MODES) {
        const option = document.createElement('option')
        option.value = mode
        option.textContent = MODE_LABELS[mode]
        modeSelect.append(option)
      }
      modeLabel.append(modeSelect)

      const resetButton = smallButton('대화 지우기')
      const modeRow = document.createElement('div')
      modeRow.className = 'llm-chat__mode-row'
      modeRow.append(modeLabel, resetButton)

      const endpointLabel = field('주소')
      const endpointInput = document.createElement('input')
      endpointInput.type = 'url'
      endpointInput.className = 'llm-chat__input'
      endpointInput.autocomplete = 'off'
      endpointInput.spellcheck = false
      endpointInput.placeholder = 'http://127.0.0.1:11434'
      endpointInput.setAttribute('aria-label', '로컬 LLM 주소')
      endpointLabel.append(endpointInput)

      const modelLabel = field('모델')
      const modelInput = document.createElement('input')
      modelInput.type = 'text'
      modelInput.className = 'llm-chat__input'
      modelInput.autocomplete = 'off'
      modelInput.spellcheck = false
      modelInput.placeholder = 'llama3.2'
      modelInput.setAttribute('aria-label', '로컬 LLM 모델 이름')
      modelLabel.append(modelInput)

      const defaultsButton = smallButton('기본값으로')
      const details = document.createElement('details')
      details.className = 'llm-chat__details'
      const summary = document.createElement('summary')
      summary.textContent = '연결 설정'
      details.append(summary, endpointLabel, modelLabel, defaultsButton)

      settingsPanel.append(modeRow, details)

      const status = document.createElement('p')
      status.className = 'llm-chat__status'
      status.setAttribute('role', 'status')
      status.setAttribute('aria-live', 'polite')

      const log = document.createElement('div')
      log.className = 'llm-chat__messages'
      log.setAttribute('role', 'log')
      log.setAttribute('aria-live', 'polite')
      log.setAttribute('aria-label', 'AI 대화')

      const empty = document.createElement('p')
      empty.className = 'llm-chat__empty'
      empty.textContent = '로컬 LLM 또는 Mock 모드와 대화해 보세요.'
      log.append(empty)

      const form = document.createElement('form')
      form.className = 'llm-chat__composer'

      const prompt = document.createElement('textarea')
      prompt.className = 'llm-chat__prompt'
      prompt.rows = 1
      prompt.placeholder = '메시지를 입력하세요'
      prompt.setAttribute('aria-label', 'AI에게 보낼 메시지')

      const sendButton = document.createElement('button')
      sendButton.type = 'submit'
      sendButton.className = 'llm-chat__send'
      sendButton.textContent = '전송'

      form.append(prompt, sendButton)
      root.append(settingsPanel, status, log, form)
      body.append(root)

      const defaultStatus = (): string =>
        settings.mode === 'mock'
          ? `Mock 테스트 모드 · ${MOCK_HINT}`
          : `${MODE_LABELS[settings.mode]} · ${modelFor(settings) || '모델 미지정'}`

      const updateStatus = (message?: string, tone?: 'busy' | 'error'): void => {
        status.textContent = message ?? defaultStatus()
        if (tone === undefined) delete status.dataset['tone']
        else status.dataset['tone'] = tone
      }

      const updateSendState = (): void => {
        sendButton.disabled = busy || prompt.value.trim().length === 0
      }

      const syncControls = (): void => {
        const mock = settings.mode === 'mock'
        modeSelect.value = settings.mode
        details.hidden = mock
        endpointLabel.hidden = mock
        modelLabel.hidden = mock
        endpointInput.value = endpointFor(settings)
        modelInput.value = modelFor(settings)
        endpointInput.placeholder =
          settings.mode === 'openai' ? 'http://127.0.0.1:1234/v1' : 'http://127.0.0.1:11434'
        modelInput.placeholder = settings.mode === 'openai' ? 'local-model' : 'llama3.2'
        modeSelect.disabled = busy
        endpointInput.disabled = busy
        modelInput.disabled = busy
        defaultsButton.disabled = busy || mock
        resetButton.disabled = busy || messages.length === 0
        prompt.disabled = busy
        updateStatus()
        updateSendState()
      }

      const renderMessages = (): void => {
        log.replaceChildren(empty, ...messages.map(messageBubble))
        empty.hidden = messages.length > 0
        log.scrollTop = log.scrollHeight
      }

      const persistSettings = (): void => {
        try {
          localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
        } catch {
          // Private-mode storage failures must not break the panel.
        }
      }

      const persistHistory = (): void => {
        const stored: LlmChatMessage[] = messages
          .filter((message) => !message.pending && !message.error)
          .map((message) => ({ role: message.role, content: message.content }))
        try {
          localStorage.setItem(HISTORY_KEY, JSON.stringify(stored.slice(-MAX_STORED_MESSAGES)))
        } catch {
          // Private-mode storage failures must not break the panel.
        }
      }

      const waitForMock = (): Promise<void> =>
        new Promise((resolve) => {
          resolveMock = resolve
          mockTimer = window.setTimeout(() => {
            mockTimer = undefined
            resolveMock = undefined
            resolve()
          }, MOCK_DELAY_MS)
        })

      const requestReply = async (context: readonly ChatMessage[]): Promise<string> => {
        if (settings.mode === 'mock') {
          await waitForMock()
          const lastUser = [...context].reverse().find((message) => message.role === 'user')
          return mockReply(lastUser?.content ?? '')
        }

        const request = requestFor(settings, toTurns(context))
        controller = new AbortController()
        const timeout = window.setTimeout(() => controller?.abort(), REQUEST_TIMEOUT_MS)
        try {
          const response = await fetch(request.url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(request.body),
            signal: controller.signal,
          })
          const payload: unknown = await response.json().catch(() => null)
          if (!response.ok) {
            throw new Error(describeError(payload) ?? `HTTP ${response.status}`)
          }
          return replyFrom(settings.mode, payload)
        } catch (error) {
          if (error instanceof DOMException && error.name === 'AbortError') {
            throw new Error('로컬 LLM 응답 시간이 초과되었습니다.')
          }
          throw error
        } finally {
          window.clearTimeout(timeout)
          controller = undefined
        }
      }

      const send = async (): Promise<void> => {
        const text = prompt.value.trim()
        if (text.length === 0 || busy) return
        if (settings.mode !== 'mock' && modelFor(settings).trim().length === 0) {
          updateStatus('모델 이름을 입력하세요.', 'error')
          modelInput.focus()
          return
        }

        prompt.value = ''
        resizePrompt()
        messages.push({ role: 'user', content: text })
        const assistant: ChatMessage = { role: 'assistant', content: '', pending: true }
        messages.push(assistant)
        messages = messages.slice(-MAX_STORED_MESSAGES)
        persistHistory()
        renderMessages()

        busy = true
        syncControls()
        updateStatus('응답을 기다리는 중…', 'busy')

        try {
          const context = messages.filter(
            (message) => message !== assistant && !message.pending && !message.error,
          )
          const reply = await requestReply(context)
          if (disposed) return
          assistant.content = reply
          delete assistant.pending
          updateStatus()
        } catch (error) {
          if (disposed) return
          assistant.content = friendlyError(error, settings.mode)
          assistant.error = true
          delete assistant.pending
          updateStatus('응답을 받지 못했습니다.', 'error')
        } finally {
          if (!disposed) {
            busy = false
            persistHistory()
            renderMessages()
            syncControls()
            if (assistant.error) updateStatus('응답을 받지 못했습니다.', 'error')
            prompt.focus()
          }
        }
      }

      const resizePrompt = (): void => {
        prompt.style.height = 'auto'
        prompt.style.height = `${Math.min(prompt.scrollHeight, MAX_PROMPT_HEIGHT)}px`
      }

      modeSelect.addEventListener('change', () => {
        const next = modeSelect.value
        if (!isLlmMode(next) || next === settings.mode) return
        settings = { ...settings, mode: next }
        details.open = next !== 'mock'
        persistSettings()
        syncControls()
        prompt.focus()
      })

      endpointInput.addEventListener('input', () => {
        settings = withEndpoint(settings, endpointInput.value)
        persistSettings()
        updateStatus()
      })

      modelInput.addEventListener('input', () => {
        settings = withModel(settings, modelInput.value)
        persistSettings()
        updateStatus()
      })

      defaultsButton.addEventListener('click', () => {
        settings = withDefaults(settings)
        persistSettings()
        syncControls()
      })

      resetButton.addEventListener('click', () => {
        if (busy) return
        messages = []
        persistHistory()
        renderMessages()
        syncControls()
        updateStatus('대화를 지웠습니다.')
        prompt.focus()
      })

      prompt.addEventListener('input', () => {
        resizePrompt()
        updateSendState()
      })

      prompt.addEventListener('keydown', (event) => {
        // Korean IME composition commits with Enter; only send after composition ends.
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
          event.preventDefault()
          form.requestSubmit()
        }
      })

      form.addEventListener('submit', (event) => {
        event.preventDefault()
        void send()
      })

      syncControls()
      renderMessages()
      if (settings.mode !== 'mock') details.open = true

      return () => {
        disposed = true
        if (mockTimer !== undefined) window.clearTimeout(mockTimer)
        resolveMock?.()
        controller?.abort()
      }
    },
  })
}

function field(labelText: string): HTMLLabelElement {
  const label = document.createElement('label')
  label.className = 'llm-chat__field'
  const text = document.createElement('span')
  text.className = 'llm-chat__field-label'
  text.textContent = labelText
  label.append(text)
  return label
}

function smallButton(label: string): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'llm-chat__small'
  button.textContent = label
  return button
}

function messageBubble(message: ChatMessage): HTMLElement {
  const row = document.createElement('div')
  row.className = `llm-chat__row llm-chat__row--${message.role}`
  if (message.error) row.classList.add('llm-chat__row--error')

  const bubble = document.createElement('div')
  bubble.className = 'llm-chat__bubble'
  bubble.textContent = message.pending ? '생각 중…' : message.content
  if (message.pending) bubble.dataset['pending'] = 'true'

  row.append(bubble)
  return row
}

function toTurns(messages: readonly ChatMessage[]): LlmTurn[] {
  const turns: LlmTurn[] = [{ role: 'system', content: SYSTEM_PROMPT }]
  for (const message of messages.slice(-MAX_CONTEXT_MESSAGES)) {
    turns.push({ role: message.role, content: message.content })
  }
  return turns
}

function loadSettings(): LlmSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    return coerceSettings(raw === null ? undefined : JSON.parse(raw))
  } catch {
    return coerceSettings(undefined)
  }
}

function loadHistory(): ChatMessage[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY)
    return raw === null ? [] : parseHistory(JSON.parse(raw))
  } catch {
    return []
  }
}

function friendlyError(error: unknown, mode: LlmMode): string {
  const detail =
    error instanceof TypeError
      ? '로컬 LLM 서버에 연결하지 못했습니다. 서버 실행 여부와 CORS 허용을 확인하세요.'
      : error instanceof Error
        ? error.message
        : String(error)
  const hint =
    mode === 'ollama'
      ? 'Ollama가 실행 중인지, 주소가 http://127.0.0.1:11434인지 확인하세요. 필요하면 OLLAMA_ORIGINS에 이 페이지 주소를 추가하세요.'
      : 'LM Studio 같은 OpenAI 호환 서버가 실행 중인지, 주소와 모델 이름이 맞는지 확인하세요. CORS가 막혀 있으면 서버에서 이 페이지 주소를 허용하세요.'
  return `${detail}\n\n${hint}\nMock 모드로 바꾸면 로컬 LLM 없이 테스트할 수 있습니다.`
}
