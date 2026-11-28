import type { ChatClientApi } from '../core/client-plugin.ts'

/** One client plugin served by the app. */
interface ServedClientPlugin {
  name: string
  version: string
  module: string
  styles: string[]
}

const injectedStyles = new Set<string>()

/**
 * Load every client plugin the server advertises and install it with the UI API.
 *
 * A failing plugin is reported and skipped so one broken package cannot stop
 * the chat or the other panels.
 */
export async function loadClientPlugins(api: ChatClientApi): Promise<void> {
  const plugins = await fetchClientPlugins()
  for (const plugin of plugins) {
    for (const href of plugin.styles) injectStylesheet(href)
    try {
      const module = (await import(plugin.module)) as { default?: unknown }
      const install = module.default
      if (typeof install !== 'function') {
        console.warn(`client plugin "${plugin.name}" must default-export an install function`)
        continue
      }
      install(api)
    } catch (error) {
      console.warn(`client plugin "${plugin.name}" failed to load`, error)
    }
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
    typeof entry['module'] === 'string' &&
    Array.isArray(entry['styles']) &&
    entry['styles'].every((style) => typeof style === 'string')
  )
}

function injectStylesheet(href: string): void {
  if (injectedStyles.has(href)) return
  injectedStyles.add(href)
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = href
  link.dataset['pluginStyle'] = href
  document.head.append(link)
}
