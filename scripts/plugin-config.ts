import { readFile } from 'node:fs/promises'
import { isAbsolute, join, resolve, sep } from 'node:path'
import type { PluginKind } from '../src/core/client-plugin.ts'

/** Source configuration file read from a plugin directory. */
export const PLUGIN_CONFIG_FILE = 'plugin.config.json'

const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/
const MAX_STYLES = 20
const CONFIG_KEYS = new Set([
  'name',
  'version',
  'description',
  'kind',
  'server',
  'client',
  'styles',
  'outDir',
])

/** One plugin project as described by `plugin.config.json`. */
export interface PluginSourceConfig {
  /** Absolute plugin directory the config was read from. */
  directory: string
  /** Runtime name; must match `^[a-z0-9][a-z0-9-]{1,63}$`. */
  name: string
  /** Package version; must look like `1.2.3`. */
  version: string
  description: string
  /** UI a client entry contributes; omitted means `panel` at runtime. */
  kind?: PluginKind
  /** Absolute path to the Node entry whose default export is a plugin factory. */
  server?: string
  /** Absolute path to the browser entry whose default export is an install function. */
  client?: string
  /** Absolute paths to stylesheets copied beside the client bundle. */
  styles: string[]
  /** Absolute output directory; omitted uses the builder default. */
  outDir?: string
}

/**
 * Read and validate `plugin.config.json` from a plugin directory.
 *
 * @param pluginDir Directory that contains `plugin.config.json`.
 * @throws when the file is missing, is not valid JSON, or fails validation.
 */
export async function readPluginConfig(pluginDir: string): Promise<PluginSourceConfig> {
  const directory = resolve(pluginDir)
  const path = join(directory, PLUGIN_CONFIG_FILE)

  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    throw new Error(`Cannot read "${path}": ${error instanceof Error ? error.message : String(error)}`)
  }

  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new Error(
      `"${path}" is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    )
  }

  return parsePluginConfig(raw, directory)
}

/**
 * Validate a parsed plugin configuration.
 *
 * Paths are resolved against `pluginDir` and must stay inside it, so a built
 * package never reaches into another part of the repository.
 *
 * @param raw Parsed JSON value from `plugin.config.json`.
 * @param pluginDir Plugin directory relative paths resolve against.
 * @throws when a field is missing, malformed, unknown, or points outside the plugin.
 */
export function parsePluginConfig(raw: unknown, pluginDir: string): PluginSourceConfig {
  const directory = resolve(pluginDir)
  const source = `${PLUGIN_CONFIG_FILE} in "${directory}"`

  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`${source}: config must be a JSON object`)
  }
  const value = raw as Record<string, unknown>

  for (const key of Object.keys(value)) {
    if (!CONFIG_KEYS.has(key)) {
      throw new Error(`${source}: unknown key "${key}"`)
    }
  }

  const name = value['name']
  if (typeof name !== 'string' || !NAME_PATTERN.test(name)) {
    throw new Error(`${source}: "name" must match ${String(NAME_PATTERN)}`)
  }

  const version = value['version']
  if (typeof version !== 'string' || !VERSION_PATTERN.test(version)) {
    throw new Error(`${source}: "version" must look like 1.2.3`)
  }

  const description = value['description']
  if (typeof description !== 'string' || description.trim().length === 0) {
    throw new Error(`${source}: "description" must be a non-empty string`)
  }

  const kind = value['kind']
  if (kind !== undefined && kind !== 'view' && kind !== 'panel') {
    throw new Error(`${source}: "kind" must be "view" or "panel"`)
  }

  const server = readPath(value['server'], 'server', source, directory)
  const client = readPath(value['client'], 'client', source, directory)
  if (server === undefined && client === undefined) {
    throw new Error(`${source}: must declare "server", "client", or both`)
  }
  if (kind !== undefined && client === undefined) {
    throw new Error(`${source}: "kind" requires a "client" entry`)
  }

  const styles = readStyles(value['styles'], source, directory)
  if (styles.length > 0 && client === undefined) {
    throw new Error(`${source}: "styles" requires a "client" entry`)
  }

  const outDir = readPath(value['outDir'], 'outDir', source, directory)

  const config: PluginSourceConfig = {
    directory,
    name,
    version,
    description,
    styles,
  }
  if (kind !== undefined) config.kind = kind
  if (server !== undefined) config.server = server
  if (client !== undefined) config.client = client
  if (outDir !== undefined) config.outDir = outDir
  return config
}

function readPath(
  value: unknown,
  field: string,
  source: string,
  directory: string,
): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${source}: "${field}" must be a non-empty path`)
  }
  if (isAbsolute(value)) {
    throw new Error(`${source}: "${field}" must be relative to the plugin directory`)
  }
  if (value.includes('\0')) {
    throw new Error(`${source}: "${field}" contains a null byte`)
  }
  const target = resolve(directory, value)
  if (target !== directory && !target.startsWith(directory + sep)) {
    throw new Error(`${source}: "${field}" must stay inside the plugin directory`)
  }
  return target
}

function readStyles(value: unknown, source: string, directory: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_STYLES) {
    throw new Error(`${source}: "styles" must be an array of 1-${MAX_STYLES} paths`)
  }
  return value.map((style, index) => {
    if (typeof style !== 'string' || !style.toLowerCase().endsWith('.css')) {
      throw new Error(`${source}: "styles[${index}]" must be a .css path`)
    }
    return readPath(style, `styles[${index}]`, source, directory) as string
  })
}
