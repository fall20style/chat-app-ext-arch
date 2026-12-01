import type {
  ChatClientApi,
  PanelHandle,
  PluginKind,
  ViewHandle,
} from '../core/client-plugin.ts'

/** One client plugin the server advertises. */
export interface ClientPluginEntry {
  name: string
  version: string
  description?: string
  /** `view` takes the chat area; `panel` docks beside it. */
  kind: PluginKind
  module: string
  styles: string[]
  /** Config enabled it, so it installs on page load. */
  enabled: boolean
  /** Currently installed in this tab. */
  loaded: boolean
  /** Last install failure; cleared by a successful load. */
  error?: string
}

/** Runtime registry the settings view uses to install and remove client plugins. */
export interface ClientPluginManager {
  /** Snapshot of advertised plugins and their current state. */
  list(): ClientPluginEntry[]
  /** Install one plugin; resolves even when installation fails. */
  load(name: string): Promise<void>
  /** Remove the plugin's panels, subscriptions, and styles. */
  unload(name: string): void
  /** Subscribe to state changes; returns an unsubscribe function. */
  onChange(listener: (entries: readonly ClientPluginEntry[]) => void): () => void
  /** Install every plugin the config enabled. */
  loadEnabled(): Promise<void>
}

/** One client plugin served by the app. */
interface ServedClientPlugin {
  name: string
  version: string
  description?: string
  kind?: PluginKind
  module: string
  styles: string[]
  enabled: boolean
}

interface InstalledPlugin {
  panels: PanelHandle[]
  views: ViewHandle[]
  cleanups: Array<() => void>
  styles: string[]
}

interface StyleLink {
  element: HTMLLinkElement
  users: number
}

/**
 * Create the runtime registry for client plugins.
 *
 * Installation is scoped per plugin: panels and member subscriptions created
 * through the API are recorded so unloading removes them together. A failing
 * plugin is recorded with an error instead of breaking the chat or the other
 * plugins.
 */
export function createClientPluginManager(api: ChatClientApi): ClientPluginManager {
  const entries: ClientPluginEntry[] = []
  const installed = new Map<string, InstalledPlugin>()
  const listeners = new Set<(entries: readonly ClientPluginEntry[]) => void>()
  const styleLinks = new Map<string, StyleLink>()
  let initialized = false

  function snapshot(): ClientPluginEntry[] {
    return entries.map((entry) => ({ ...entry, styles: [...entry.styles] }))
  }

  function notify(): void {
    const current = snapshot()
    for (const listener of listeners) listener(current)
  }

  function find(name: string): ClientPluginEntry | undefined {
    return entries.find((entry) => entry.name === name)
  }

  function acquireStyle(href: string, record: InstalledPlugin): void {
    record.styles.push(href)
    const existing = styleLinks.get(href)
    if (existing) {
      existing.users += 1
      return
    }
    const element = document.createElement('link')
    element.rel = 'stylesheet'
    element.href = href
    element.dataset['pluginStyle'] = href
    document.head.append(element)
    styleLinks.set(href, { element, users: 1 })
  }

  function releaseStyle(href: string): void {
    const existing = styleLinks.get(href)
    if (!existing) return
    existing.users -= 1
    if (existing.users > 0) return
    existing.element.remove()
    styleLinks.delete(href)
  }

  function scopedApi(record: InstalledPlugin): ChatClientApi {
    return {
      getSelf: () => api.getSelf(),
      getMembers: () => api.getMembers(),
      onMembers(listener) {
        const unsubscribe = api.onMembers(listener)
        record.cleanups.push(unsubscribe)
        return unsubscribe
      },
      mountPanel(options) {
        const handle = api.mountPanel(options)
        record.panels.push(handle)
        return handle
      },
      getMessages: () => api.getMessages(),
      onMessages(listener) {
        const unsubscribe = api.onMessages(listener)
        record.cleanups.push(unsubscribe)
        return unsubscribe
      },
      sendMessage: (text) => api.sendMessage(text),
      isConnected: () => api.isConnected(),
      onConnection(listener) {
        const unsubscribe = api.onConnection(listener)
        record.cleanups.push(unsubscribe)
        return unsubscribe
      },
      getMaxTextLength: () => api.getMaxTextLength(),
      mountView(options) {
        const handle = api.mountView(options)
        record.views.push(handle)
        return handle
      },
      getPlugins: () => api.getPlugins(),
    }
  }

  function releaseInstalled(record: InstalledPlugin): void {
    for (const cleanup of record.cleanups.reverse()) cleanup()
    for (const panel of record.panels) panel.remove()
    for (const view of record.views) view.remove()
    for (const href of record.styles) releaseStyle(href)
  }

  async function install(entry: ClientPluginEntry): Promise<void> {
    const record: InstalledPlugin = { panels: [], views: [], cleanups: [], styles: [] }
    try {
      for (const href of entry.styles) acquireStyle(href, record)
      const module = (await import(entry.module)) as { default?: unknown }
      const installPlugin = module.default
      if (typeof installPlugin !== 'function') {
        throw new Error('기본 export가 설치 함수가 아닙니다.')
      }
      const cleanup = installPlugin(scopedApi(record))
      if (typeof cleanup === 'function') record.cleanups.push(cleanup)
      installed.set(entry.name, record)
      entry.loaded = true
      delete entry.error
    } catch (error) {
      releaseInstalled(record)
      entry.loaded = false
      entry.error = error instanceof Error ? error.message : String(error)
    }
    notify()
  }

  return {
    list: snapshot,

    async load(name) {
      const entry = find(name)
      if (!entry || entry.loaded) return
      await install(entry)
    },

    unload(name) {
      const entry = find(name)
      const record = installed.get(name)
      if (!entry || !record) return
      releaseInstalled(record)
      installed.delete(name)
      entry.loaded = false
      delete entry.error
      notify()
    },

    onChange(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    async loadEnabled() {
      if (initialized) return
      initialized = true
      const served = await fetchClientPlugins()
      entries.push(...served.map((plugin) => ({ ...plugin, kind: plugin.kind ?? 'panel', loaded: false })))
      notify()
      for (const entry of entries) {
        if (entry.enabled) await install(entry)
      }
    },
  }
}

async function fetchClientPlugins(): Promise<ServedClientPlugin[]> {
  let response: Response
  try {
    response = await fetch('/plugins/index.json', { cache: 'no-store' })
  } catch (error) {
    console.warn('client plugin index unavailable', error)
    return []
  }
  if (!response.ok) return []
  const raw: unknown = await response.json().catch(() => [])
  if (!Array.isArray(raw)) return []
  return raw.filter(isServedClientPlugin)
}

function isServedClientPlugin(value: unknown): value is ServedClientPlugin {
  if (typeof value !== 'object' || value === null) return false
  const entry = value as Record<string, unknown>
  return (
    typeof entry['name'] === 'string' &&
    typeof entry['version'] === 'string' &&
    (entry['description'] === undefined || typeof entry['description'] === 'string') &&
    (entry['kind'] === undefined || entry['kind'] === 'view' || entry['kind'] === 'panel') &&
    typeof entry['module'] === 'string' &&
    Array.isArray(entry['styles']) &&
    entry['styles'].every((style) => typeof style === 'string') &&
    typeof entry['enabled'] === 'boolean'
  )
}
