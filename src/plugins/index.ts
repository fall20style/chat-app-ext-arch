import { isAbsolute, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Plugin } from '../core/kernel.ts'
import type { ChatConfig } from '../server/config.ts'
import { createMemoryHistoryPlugin } from './history-memory.ts'
import { createBroadcastRouterPlugin } from './router-broadcast.ts'
import { createEchoRouterPlugin } from './router-echo.ts'

/** Factory signature for built-in and external plugins. */
export type PluginFactory = (config: ChatConfig) => Plugin

/**
 * Built-in catalog. These names are valid entries in `plugins` inside
 * `echochat.config.json`.
 */
const BUILTINS: Record<string, PluginFactory> = {
  'history-memory': (config) => createMemoryHistoryPlugin({ capacity: config.historyCapacity }),
  'router-echo': () => createEchoRouterPlugin(),
  'router-broadcast': () => createBroadcastRouterPlugin(),
}

/** Names accepted from the built-in catalog, for error messages and docs. */
export function builtinPluginNames(): string[] {
  return Object.keys(BUILTINS)
}

/**
 * Resolve one configured plugin spec.
 *
 * A spec is either a built-in name or a relative/absolute path (or `file:` URL)
 * to a module whose default export is a plugin factory. External modules are
 * shape-checked because their contents are outside the type system.
 *
 * @param baseDir Directory relative specs resolve against, normally the
 * directory holding `echochat.config.json`.
 */
export async function loadPlugin(spec: string, config: ChatConfig, baseDir: string): Promise<Plugin> {
  const builtin = BUILTINS[spec]
  if (builtin) return builtin(config)

  if (!isModuleSpec(spec)) {
    throw new Error(
      `Unknown plugin "${spec}". Use a built-in (${builtinPluginNames().join(', ')}) ` +
        `or a path to a plugin module.`,
    )
  }

  const url = spec.startsWith('file:') ? spec : pathToFileURL(isAbsolute(spec) ? spec : resolve(baseDir, spec)).href
  let module: unknown
  try {
    module = await import(url)
  } catch (error) {
    throw new Error(`Failed to import plugin module "${spec}": ${String(error)}`)
  }

  const factory = readFactory(module, spec)
  return assertPlugin(factory(config), spec)
}

function isModuleSpec(spec: string): boolean {
  return spec.startsWith('.') || spec.startsWith('file:') || isAbsolute(spec)
}

function readFactory(module: unknown, spec: string): PluginFactory {
  if (typeof module !== 'object' || module === null) {
    throw new Error(`Plugin module "${spec}" did not evaluate to a module object`)
  }
  const factory = (module as Record<string, unknown>)['default']
  if (typeof factory !== 'function') {
    throw new Error(`Plugin module "${spec}" must default-export a factory: (config) => Plugin`)
  }
  return factory as PluginFactory
}

function assertPlugin(value: unknown, spec: string): Plugin {
  if (typeof value !== 'object' || value === null) {
    throw new Error(`Plugin factory in "${spec}" must return a plugin object`)
  }
  const plugin = value as Record<string, unknown>
  if (typeof plugin['name'] !== 'string' || plugin['name'].length === 0) {
    throw new Error(`Plugin from "${spec}" must have a non-empty string name`)
  }
  if (typeof plugin['apply'] !== 'function') {
    throw new Error(`Plugin "${plugin['name']}" from "${spec}" must define apply(context)`)
  }
  return value as Plugin
}
