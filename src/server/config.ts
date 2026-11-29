import { readFile } from 'node:fs/promises'

/** Configuration read from `echochat.config.json`. Every field is required. */
export interface ChatConfig {
  /** Interface the HTTP and WebSocket server binds to. */
  host: string
  port: number
  /** Plugin specs loaded in order. Exactly one must provide the router service. */
  plugins: string[]
  /** Optional directory scanned for extra client plugin zips, relative to the config file. */
  pluginCatalog?: string
  /** Entries kept per participant by `history-memory`. */
  historyCapacity: number
  /** Maximum accepted message length in characters. */
  messageMaxLength: number
}

/**
 * Validate raw configuration.
 *
 * @throws when a field is missing or out of range; the message names the field
 * so a misconfiguration fails at boot instead of later.
 */
export function parseConfig(raw: unknown): ChatConfig {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('config must be a JSON object')
  }
  const value = raw as Record<string, unknown>

  const host = value['host']
  if (typeof host !== 'string' || host.trim().length === 0) {
    throw new Error('"host" must be a non-empty string, e.g. "127.0.0.1"')
  }

  const port = value['port']
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('"port" must be an integer between 1 and 65535')
  }

  const plugins = value['plugins']
  if (!Array.isArray(plugins) || plugins.length === 0) {
    throw new Error('"plugins" must be a non-empty array of plugin names or module paths')
  }
  if (!plugins.every((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)) {
    throw new Error('every "plugins" entry must be a non-empty string')
  }

  const pluginCatalog = value['pluginCatalog']
  if (
    pluginCatalog !== undefined &&
    (typeof pluginCatalog !== 'string' || pluginCatalog.trim().length === 0)
  ) {
    throw new Error('"pluginCatalog" must be a non-empty directory path when present')
  }

  const historyCapacity = value['historyCapacity']
  if (typeof historyCapacity !== 'number' || !Number.isInteger(historyCapacity) || historyCapacity < 1) {
    throw new Error('"historyCapacity" must be a positive integer')
  }

  const messageMaxLength = value['messageMaxLength']
  if (typeof messageMaxLength !== 'number' || !Number.isInteger(messageMaxLength) || messageMaxLength < 1) {
    throw new Error('"messageMaxLength" must be a positive integer')
  }

  const config: ChatConfig = {
    host: host.trim(),
    port,
    plugins: [...plugins],
    historyCapacity,
    messageMaxLength,
  }
  if (typeof pluginCatalog === 'string') config.pluginCatalog = pluginCatalog.trim()
  return config
}

/**
 * Read and validate a configuration file.
 *
 * @param path Absolute or relative path to the JSON file.
 * @throws when the file is unreadable, is not JSON, or fails validation.
 */
export async function loadConfig(path: string): Promise<ChatConfig> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    throw new Error(`Cannot read config file "${path}": ${String(error)}`)
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new Error(`Config file "${path}" is not valid JSON: ${String(error)}`)
  }
  try {
    return parseConfig(raw)
  } catch (error) {
    throw new Error(`Config file "${path}": ${error instanceof Error ? error.message : String(error)}`)
  }
}
