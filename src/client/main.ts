import type { ChatClientApi } from '../core/client-plugin.ts'
import type { ClientFrame, ServerFrame } from '../core/protocol.ts'
import type { InboxEntry, Member } from '../core/types.ts'
import { createDockHost } from './docks.ts'
import { createClientPluginManager } from './plugins.ts'
import { createSettingsView } from './settings.ts'

const IDENTITY_KEY = 'echochat.participant'
const NAME_KEY = 'echochat.name'
const RECONNECT_BASE_MS = 600
const RECONNECT_MAX_MS = 8_000
const NAME_MAX_LENGTH = 24
const COMPOSER_MAX_HEIGHT = 140

interface Elements {
  status: HTMLElement
  statusText: HTMLElement
  routerName: HTMLElement
  members: HTMLElement
  messages: HTMLElement
  list: HTMLElement
  empty: HTMLElement
  notice: HTMLElement
  composer: HTMLFormElement
  input: HTMLTextAreaElement
  send: HTMLButtonElement
  dockLeft: HTMLElement
  dockRight: HTMLElement
  settings: HTMLElement
  settingsOpen: HTMLButtonElement
}

interface Identity {
  participant: string
  name: string
}

interface State {
  self: Member | null
  members: Member[]
  connected: boolean
}

const elements = {
  status: required<HTMLElement>('status'),
  statusText: required<HTMLElement>('status-text'),
  routerName: required<HTMLElement>('router-name'),
  members: required<HTMLElement>('members'),
  messages: required<HTMLElement>('messages'),
  list: required<HTMLElement>('message-list'),
  empty: required<HTMLElement>('empty'),
  notice: required<HTMLElement>('notice'),
  composer: required<HTMLFormElement>('composer'),
  input: required<HTMLTextAreaElement>('input'),
  send: required<HTMLButtonElement>('send'),
  dockLeft: required<HTMLElement>('dock-left'),
  dockRight: required<HTMLElement>('dock-right'),
  settings: required<HTMLElement>('settings'),
  settingsOpen: required<HTMLButtonElement>('settings-open'),
} satisfies Elements

const state: State = {
  self: null,
  members: [],
  connected: false,
}

const identity = loadIdentity()
const timeFormat = new Intl.DateTimeFormat('ko-KR', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

let socket: WebSocket | null = null
let reconnectAttempt = 0
let reconnectTimer: number | undefined
let shuttingDown = false
let noticeTimer: number | undefined

const memberListeners = new Set<(members: readonly Member[]) => void>()
const docks = createDockHost({ left: elements.dockLeft, right: elements.dockRight })

const clientApi: ChatClientApi = {
  getSelf: () => state.self,
  getMembers: () => state.members,
  onMembers(listener) {
    memberListeners.add(listener)
    return () => {
      memberListeners.delete(listener)
    }
  },
  mountPanel: (options) => docks.mountPanel(options),
}

function required<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id)
  if (!element) throw new Error(`missing element #${id}`)
  return element as T
}

function loadIdentity(): Identity {
  const params = new URLSearchParams(location.search)
  const participant = readSession(IDENTITY_KEY) ?? createId()
  writeSession(IDENTITY_KEY, participant)

  const fromUrl = params.get('name')?.trim().slice(0, NAME_MAX_LENGTH)
  const stored = readStored(NAME_KEY)
  const name = fromUrl && fromUrl.length > 0 ? fromUrl : stored && stored.length > 0 ? stored : '나'
  // A per-tab `?name=` must not overwrite the name other tabs use by default.
  if (!fromUrl) writeStored(NAME_KEY, name)

  return { participant, name }
}

function readSession(key: string): string | null {
  try {
    return sessionStorage.getItem(key)
  } catch {
    return null
  }
}

function writeSession(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value)
  } catch {
    // Private-mode storage failures must not block chatting.
  }
}

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Private-mode storage failures must not block chatting.
  }
}

function createId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function connect(): void {
  setStatus('connecting')
  const protocol = location.protocol === 'https:' ? 'wss' : 'ws'
  const query = new URLSearchParams({ participant: identity.participant, name: identity.name })
  const next = new WebSocket(`${protocol}://${location.host}/ws?${query.toString()}`)
  socket = next

  next.addEventListener('open', () => {
    reconnectAttempt = 0
    state.connected = true
    setStatus('open')
    updateSendState()
  })

  next.addEventListener('message', (event) => {
    let frame: ServerFrame
    try {
      frame = JSON.parse(String(event.data)) as ServerFrame
    } catch {
      console.warn('discarding unreadable server frame')
      return
    }
    handleFrame(frame)
  })

  next.addEventListener('close', () => {
    state.connected = false
    setStatus('closed')
    updateSendState()
    if (!shuttingDown) scheduleReconnect()
  })

  next.addEventListener('error', () => {
    next.close()
  })
}

function scheduleReconnect(): void {
  if (reconnectTimer !== undefined) return
  const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** reconnectAttempt)
  reconnectAttempt += 1
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = undefined
    connect()
  }, delay)
}

function handleFrame(frame: ServerFrame): void {
  switch (frame.type) {
    case 'hello': {
      state.self = frame.self
      state.members = frame.members
      elements.routerName.textContent = frame.router
      elements.input.maxLength = frame.limits.maxTextLength
      renderMembers()
      notifyMembers()
      renderHistory(frame.history)
      return
    }
    case 'message': {
      appendEntry({ kind: frame.kind, message: frame.message })
      return
    }
    case 'members': {
      state.members = frame.members
      renderMembers()
      notifyMembers()
      return
    }
    case 'error': {
      showNotice(frame.message)
      return
    }
  }
}

function setStatus(next: 'connecting' | 'open' | 'closed'): void {
  const labels = { connecting: '연결 중', open: '연결됨', closed: '연결 끊김' } as const
  elements.status.dataset['state'] = next
  elements.statusText.textContent = labels[next]
}

function renderMembers(): void {
  const items = state.members.map((member) => {
    const item = document.createElement('li')
    item.className = 'member'
    if (member.id === state.self?.id) item.classList.add('member--self')

    const dot = document.createElement('span')
    dot.className = 'member__dot'
    dot.style.background = hueFor(member.id)

    const label = document.createElement('span')
    label.textContent =
      member.id === state.self?.id && member.name !== '나' ? `${member.name} (나)` : member.name

    item.append(dot, label)
    return item
  })
  elements.members.replaceChildren(...items)
}

function notifyMembers(): void {
  for (const listener of memberListeners) listener(state.members)
}

function renderHistory(history: InboxEntry[]): void {
  elements.list.replaceChildren(...history.map(messageElement))
  elements.empty.hidden = history.length > 0
  elements.messages.scrollTop = elements.messages.scrollHeight
}

function appendEntry(entry: InboxEntry): void {
  const nearBottom =
    elements.messages.scrollHeight - elements.messages.scrollTop - elements.messages.clientHeight < 80
  elements.list.append(messageElement(entry))
  elements.empty.hidden = true
  if (nearBottom) elements.messages.scrollTop = elements.messages.scrollHeight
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

function hueFor(id: string): string {
  let hash = 0
  for (const character of id) hash = (hash * 31 + (character.codePointAt(0) ?? 0)) % 360
  return `hsl(${hash} 70% 62%)`
}

function showNotice(message: string): void {
  elements.notice.textContent = message
  elements.notice.hidden = false
  if (noticeTimer !== undefined) window.clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => {
    elements.notice.hidden = true
  }, 4_000)
}

function submit(): void {
  const text = elements.input.value.trim()
  if (text.length === 0 || !socket || socket.readyState !== WebSocket.OPEN) return
  const frame: ClientFrame = { type: 'send', text }
  socket.send(JSON.stringify(frame))
  elements.input.value = ''
  resizeInput()
  updateSendState()
  elements.input.focus()
}

function updateSendState(): void {
  elements.send.disabled = !state.connected || elements.input.value.trim().length === 0
}

function resizeInput(): void {
  elements.input.style.height = 'auto'
  elements.input.style.height = `${Math.min(elements.input.scrollHeight, COMPOSER_MAX_HEIGHT)}px`
}

elements.composer.addEventListener('submit', (event) => {
  event.preventDefault()
  submit()
})

elements.input.addEventListener('input', () => {
  resizeInput()
  updateSendState()
})

elements.input.addEventListener('keydown', (event) => {
  // Korean IME composition commits with Enter; only send after composition ends.
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    submit()
  }
})

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !state.connected) {
    if (reconnectTimer !== undefined) {
      window.clearTimeout(reconnectTimer)
      reconnectTimer = undefined
    }
    connect()
  }
})

window.addEventListener('beforeunload', () => {
  shuttingDown = true
  socket?.close(1000, 'leaving')
})

setStatus('connecting')
renderMembers()
updateSendState()
connect()

const pluginManager = createClientPluginManager(clientApi)
createSettingsView({
  root: elements.settings,
  trigger: elements.settingsOpen,
  manager: pluginManager,
})
void pluginManager.loadEnabled()
