import type {
  ChatClientApi,
  ViewHandle,
  ViewOptions,
} from '../core/client-plugin.ts'
import type { ClientFrame, ServerFrame } from '../core/protocol.ts'
import type { InboxEntry, Member } from '../core/types.ts'
import { createDockHost } from './docks.ts'
import { createClientPluginManager, type ClientPluginManager } from './plugins.ts'
import { createSettingsView } from './settings.ts'

const IDENTITY_KEY = 'echochat.participant'
const NAME_KEY = 'echochat.name'
const RECONNECT_BASE_MS = 600
const RECONNECT_MAX_MS = 8_000
const NAME_MAX_LENGTH = 24
const DEFAULT_MAX_TEXT_LENGTH = 4_000

interface Elements {
  status: HTMLElement
  statusText: HTMLElement
  routerName: HTMLElement
  members: HTMLElement
  notice: HTMLElement
  view: HTMLElement
  viewEmpty: HTMLElement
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
  entries: InboxEntry[]
  connected: boolean
  maxTextLength: number
}

interface ActiveView {
  id: string
  element: HTMLElement
  cleanup: (() => void) | undefined
}

const elements = {
  status: required<HTMLElement>('status'),
  statusText: required<HTMLElement>('status-text'),
  routerName: required<HTMLElement>('router-name'),
  members: required<HTMLElement>('members'),
  notice: required<HTMLElement>('notice'),
  view: required<HTMLElement>('chat-view'),
  viewEmpty: required<HTMLElement>('chat-view-empty'),
  dockLeft: required<HTMLElement>('dock-left'),
  dockRight: required<HTMLElement>('dock-right'),
  settings: required<HTMLElement>('settings'),
  settingsOpen: required<HTMLButtonElement>('settings-open'),
} satisfies Elements

const state: State = {
  self: null,
  members: [],
  entries: [],
  connected: false,
  maxTextLength: DEFAULT_MAX_TEXT_LENGTH,
}

const identity = loadIdentity()

let socket: WebSocket | null = null
let reconnectAttempt = 0
let reconnectTimer: number | undefined
let shuttingDown = false
let noticeTimer: number | undefined
let activeView: ActiveView | null = null
let pluginManager: ClientPluginManager | null = null

const memberListeners = new Set<(members: readonly Member[]) => void>()
const messageListeners = new Set<(entries: readonly InboxEntry[]) => void>()
const connectionListeners = new Set<(connected: boolean) => void>()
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
  getMessages: () => state.entries,
  onMessages(listener) {
    messageListeners.add(listener)
    return () => {
      messageListeners.delete(listener)
    }
  },
  sendMessage,
  isConnected: () => state.connected,
  onConnection(listener) {
    connectionListeners.add(listener)
    return () => {
      connectionListeners.delete(listener)
    }
  },
  getMaxTextLength: () => state.maxTextLength,
  mountView,
  getPlugins() {
    if (pluginManager === null) {
      throw new Error('클라이언트 플러그인 관리자가 아직 준비되지 않았습니다.')
    }
    return pluginManager
  },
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
    notifyConnection()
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
    notifyConnection()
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
      state.maxTextLength = frame.limits.maxTextLength
      elements.routerName.textContent = frame.router
      renderMembers()
      notifyMembers()
      state.entries = frame.history
      notifyMessages()
      return
    }
    case 'message': {
      state.entries = [...state.entries, { kind: frame.kind, message: frame.message }]
      notifyMessages()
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

function notifyMessages(): void {
  for (const listener of messageListeners) listener(state.entries)
}

function notifyConnection(): void {
  for (const listener of connectionListeners) listener(state.connected)
}

function sendMessage(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed.length === 0 || trimmed.length > state.maxTextLength) return false
  if (!socket || socket.readyState !== WebSocket.OPEN) return false
  const frame: ClientFrame = { type: 'send', text: trimmed }
  socket.send(JSON.stringify(frame))
  return true
}

function mountView(options: ViewOptions): ViewHandle {
  if (activeView !== null) {
    throw new Error(
      `채팅 뷰 "${activeView.id}"이(가) 이미 설치되어 있습니다. 그 플러그인을 먼저 내리세요.`,
    )
  }

  const element = document.createElement('section')
  element.className = 'view'
  element.dataset['viewId'] = options.id
  elements.view.append(element)
  elements.viewEmpty.hidden = true

  let cleanup: (() => void) | undefined
  try {
    const result = options.render(element)
    if (typeof result === 'function') cleanup = result
  } catch (error) {
    element.remove()
    elements.viewEmpty.hidden = false
    throw error
  }

  activeView = { id: options.id, element, cleanup }
  return {
    remove() {
      if (activeView?.element !== element) return
      activeView.cleanup?.()
      element.remove()
      activeView = null
      elements.viewEmpty.hidden = false
    },
  }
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
connect()

pluginManager = createClientPluginManager(clientApi)
createSettingsView({
  root: elements.settings,
  trigger: elements.settingsOpen,
  manager: pluginManager,
})
void pluginManager.loadEnabled()
