import { isAbsolute, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ChatConfig } from '../server/config.ts'
import historyMemoryPlugin from './history-memory.ts'
import {
  assertPlugin,
  isArchiveSpec,
  loadPluginPackage,
  readFactory,
  type LoadedPlugin,
  type PluginFactory,
} from './package.ts'
import broadcastRouterPlugin from './router-broadcast.ts'
import echoRouterPlugin from './router-echo.ts'

export type { PluginFactory }

/**
 * Built-in catalog. These names are valid entries in `plugins` inside
 * `echochat.config.json`. Each default export doubles as the packaged entry.
 */
const BUILTINS: Record<string, PluginFactory> = {
  'history-memory': historyMemoryPlugin,
  'router-echo': echoRouterPlugin,
  'router-broadcast': broadcastRouterPlugin,
}

/** Names accepted from the built-in catalog, for error messages and docs. */
export function builtinPluginNames(): string[] {
  return Object.keys(BUILTINS)
}

/**
 * Resolve one configured plugin spec.
 *
 * A spec is one of:
 * - a built-in name,
 * - a relative/absolute path (or `file:` URL) to a plugin module whose default
 *   export is a plugin factory,
 * - a path to a `.zip` package produced by `pnpm pack:plugins`.
 *
 * Module and archive contents are shape-checked because they are outside the
 * type system.
 *
 * @param baseDir Directory relative specs resolve against, normally the
 * directory holding `echochat.config.json`.
 */
export async function loadPlugin(
  spec: string,
  config: ChatConfig,
  baseDir: string,
): Promise<LoadedPlugin> {
  const builtin = BUILTINS[spec]
  if (builtin) return { plugin: builtin(config) }

  if (isArchiveSpec(spec)) return loadPluginPackage(spec, config, baseDir)

  if (!isModuleSpec(spec)) {
    throw new Error(
      `Unknown plugin "${spec}". Use a built-in (${builtinPluginNames().join(', ')}), ` +
        `a .zip package, or a path to a plugin module.`,
    )
  }

  const url =
    spec.startsWith('file:')
      ? spec
      : pathToFileURL(isAbsolute(spec) ? spec : resolve(baseDir, spec)).href
  let module: unknown
  try {
    module = await import(url)
  } catch (error) {
    throw new Error(`Failed to import plugin module "${spec}": ${String(error)}`)
  }

  return { plugin: assertPlugin(readFactory(module, spec)(config), spec) }
}

function isModuleSpec(spec: string): boolean {
  return spec.startsWith('.') || spec.startsWith('file:') || isAbsolute(spec)
}
