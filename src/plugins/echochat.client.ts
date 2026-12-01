import type { ChatClientApi } from '../core/client-plugin.ts'
import type { InboxEntry } from '../core/types.ts'

const COMPOSER_MAX_HEIGHT = 140
const timeFormat = new Intl.DateTimeFormat('ko-KR', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

/**
 * Default EchoChat view.
 *
 * Client-only plugin: it draws the main message list and composer from the
 * inbox the host API exposes. Swapping this plugin for another chat view
 * replaces the whole conversation area, while routing and history stay in the
 * server plugins.
 */
export default function installEchoChat(api: ChatClientApi): void {
  api.mountView({
    id: 'echochat',
    render(body) {
      body.classList.add('echochat')

      const messages = document.createElement('section')
      messages.className = 'messages'
      messages.setAttribute('aria-label', '메시지')

      const list = document.createElement('ol')
      list.className = 'messages__list'
      list.setAttribute('aria-live', 'polite')

      const empty = document.createElement('p')
      empty.className = 'empty'
      empty.textContent = '아직 메시지가 없어요. 첫 메시지를 보내보세요.'

      messages.append(list, empty)

      const form = document.createElement('form')
      form.className = 'composer'

      const label = document.createElement('label')
      label.className = 'sr-only'
      label.htmlFor = 'message-input'
      label.textContent = '메시지'

      const input = document.createElement('textarea')
      input.id = 'message-input'
      input.className = 'composer__input'
      input.rows = 1
      input.placeholder = '메시지를 입력하세요'
      input.autocomplete = 'off'
      input.spellcheck = false
      input.maxLength = api.getMaxTextLength()

      const send = document.createElement('button')
      send.type = 'submit'
      send.className = 'composer__send'
      send.setAttribute('aria-label', '보내기')

      const arrow = document.createElement('span')
      arrow.setAttribute('aria-hidden', 'true')
      arrow.textContent = '↑'
      send.append(arrow)

      form.append(label, input, send)

      const hint = document.createElement('p')
      hint.className = 'hint'
      hint.textContent = 'Enter로 전송 · Shift+Enter로 줄바꿈'

      body.append(messages, form, hint)

      let connected = api.isConnected()
      let rendered: readonly InboxEntry[] = []

      const updateSendState = (): void => {
        send.disabled = !connected || input.value.trim().length === 0
      }

      const resizeInput = (): void => {
        input.style.height = 'auto'
        input.style.height = `${Math.min(input.scrollHeight, COMPOSER_MAX_HEIGHT)}px`
      }

      const render = (entries: readonly InboxEntry[], scrollToEnd: boolean): void => {
        const nearBottom =
          messages.scrollHeight - messages.scrollTop - messages.clientHeight < 80
        const appended =
          entries.length >= rendered.length &&
          rendered.every((entry, index) => entries[index] === entry)
        if (appended) {
          for (const entry of entries.slice(rendered.length)) list.append(messageElement(entry))
        } else {
          list.replaceChildren(...entries.map(messageElement))
        }
        rendered = entries
        empty.hidden = entries.length > 0
        if (scrollToEnd || nearBottom) messages.scrollTop = messages.scrollHeight
      }

      const submit = (): void => {
        if (!api.sendMessage(input.value)) return
        input.value = ''
        resizeInput()
        updateSendState()
        input.focus()
      }

      form.addEventListener('submit', (event) => {
        event.preventDefault()
        submit()
      })

      input.addEventListener('input', () => {
        resizeInput()
        updateSendState()
      })

      input.addEventListener('keydown', (event) => {
        // Korean IME composition commits with Enter; only send after composition ends.
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
          event.preventDefault()
          submit()
        }
      })

      api.onMessages((entries) => {
        input.maxLength = api.getMaxTextLength()
        render(entries, false)
      })

      api.onConnection((next) => {
        connected = next
        updateSendState()
      })

      render(api.getMessages(), true)
      updateSendState()
    },
  })
}

function messageElement(entry: InboxEntry): HTMLLIElement {
  const item = document.createElement('li')
  item.className = `msg msg--${entry.kind}`

  const meta = document.createElement('div')
  meta.className = 'msg__meta'

  if (entry.kind !== 'self') {
    const author = document.createElement('span')
    author.className = 'msg__author'
    author.textContent = entry.message.author.name
    meta.append(author)
  }

  const time = document.createElement('time')
  time.className = 'msg__time'
  time.dateTime = entry.message.sentAt
  time.textContent = timeFormat.format(new Date(entry.message.sentAt))
  meta.append(time)

  const text = document.createElement('p')
  text.className = 'msg__text'
  text.textContent = entry.message.text

  item.append(meta, text)
  return item
}
