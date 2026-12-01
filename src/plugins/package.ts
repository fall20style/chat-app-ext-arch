import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { strFromU8, unzipSync } from 'fflate'
import type { PluginKind } from '../core/client-plugin.ts'
import type { Plugin } from '../core/kernel.ts'
import type { ChatConfig } from '../server/config.ts'

/** Factory signature shared by built-in and packaged server plugins. */
export type PluginFactory = (config: ChatConfig) => Plugin

/** Manifest file every plugin archive must contain at its root. */
export const MANIFEST_FILE = 'plugin.json'

/** Archive format version this build understands. */
export const PACKAGE_API_VERSION = 1

const MAX_ARCHIVE_BYTES = 8 * 1024 * 1024
const MAX_UNPACKED_BYTES = 16 * 1024 * 1024
const MAX_ENTRIES = 200
const MAX_STYLES = 20
const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/
const MODULE_PATTERN = /\.(mjs|js|ts)$/
const STYLE_PATTERN = /\.css$/

/** Metadata read from `plugin.json` inside an archive. */
export interface PluginPackageManifest {
  name: string
  version: string
  description?: string
  /** Server entry module inside the archive, e.g. `plugin.mjs`. */
  entry?: string
  /** Browser entry module inside the archive, e.g. `client.mjs`. */
  client?: string
  /** Stylesheets shipped for the client entry, e.g. `["client.css"]`. */
  styles?: string[]
  /** UI the client entry contributes; defaults to `panel`. */
  kind?: PluginKind
  apiVersion: number
}

/** One extracted plugin package. */
export interface LoadedPackage {
  manifest: PluginPackageManifest
  /** Absolute directory the archive was extracted to. */
  directory: string
}

/** Result of resolving one configured plugin spec. */
export interface LoadedPlugin {
  /** Server-side plugin; absent for client-only packages. */
  plugin?: Plugin
  /** Extracted package metadata; absent for built-ins and loose modules. */
  package?: LoadedPackage
}

/** A client plugin package the server exposes to the browser. */
export interface ClientPluginAsset {
  name: string
  version: string
  description?: string
  /** Absolute directory the package was extracted to. */
  directory: string
  /** Browser entry relative to `directory`. */
  entry: string
  /** Stylesheets relative to `directory`. */
  styles: readonly string[]
  /** UI the client package contributes. */
  kind: PluginKind
  /** Configured at boot, so the browser installs it on page load. */
  enabled: boolean
}

/** Client packages found in the catalog directory, plus unreadable entries. */
export interface ClientPackageDiscovery {
  assets: ClientPluginAsset[]
  /** Human-readable reasons a catalog archive was skipped. */
  warnings: string[]
}

/** Options for loading an archive. */
export interface LoadPluginPackageOptions {
  /** Where archives are extracted; defaults to `<baseDir>/.echochat/plugins`. */
  cacheDir?: string
}

/** True when a plugin spec names a zip archive. */
export function isArchiveSpec(spec: string): boolean {
  return spec.toLowerCase().endsWith('.zip')
}

/**
 * Load a plugin from a zip archive.
 *
 * The archive must contain `plugin.json` at its root and at least one of a
 * server entry (`entry`) or a browser entry (`client`). Files are extracted
 * into a cache directory named after the plugin and version. Unsafe paths,
 * oversized archives, and unknown API versions are rejected before anything
 * is imported.
 *
 * @param spec Archive path relative to `baseDir`, an absolute path, or a `file:` URL.
 * @param config Configuration handed to the server plugin factory.
 * @param baseDir Directory relative specs resolve against.
 */
export async function loadPluginPackage(
  spec: string,
  config: ChatConfig,
  baseDir: string,
  options: LoadPluginPackageOptions = {},
): Promise<LoadedPlugin> {
  const cacheDir = options.cacheDir ?? join(baseDir, '.echochat', 'plugins')
  const opened = await openPackage(spec, baseDir, cacheDir)
  await extractPackage(opened)

  const loadedPackage: LoadedPackage = {
    manifest: opened.manifest,
    directory: opened.directory,
  }
  if (opened.manifest.entry === undefined) return { package: loadedPackage }

  const moduleUrl = pathToFileURL(join(opened.directory, opened.manifest.entry)).href
  let module: unknown
  try {
    module = await import(moduleUrl)
  } catch (error) {
    throw new Error(`Failed to import plugin entry from "${spec}": ${String(error)}`)
  }
  return {
    plugin: assertPlugin(readFactory(module, spec)(config), spec),
    package: loadedPackage,
  }
}

/**
 * Discover client plugin packages in a catalog directory.
 *
 * Server-only archives are validated but not extracted, because a catalog is
 * for browser views the settings screen can toggle. Archives that fail
 * validation are reported as warnings so one bad package does not stop boot.
 *
 * @param catalogDir Directory scanned for `.zip` archives.
 * @param baseDir Directory relative specs resolve against.
 */
export async function discoverClientPackages(
  catalogDir: string,
  baseDir: string,
  options: LoadPluginPackageOptions = {},
): Promise<ClientPackageDiscovery> {
  const cacheDir = options.cacheDir ?? join(baseDir, '.echochat', 'plugins')

  let files: string[]
  try {
    const entries = await readdir(catalogDir, { withFileTypes: true })
    files = entries
      .filter((entry) => entry.isFile() && isArchiveSpec(entry.name))
      .map((entry) => entry.name)
      .sort()
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return { assets: [], warnings: [] }
    throw new Error(`Cannot read plugin catalog "${catalogDir}": ${String(error)}`)
  }

  const assets: ClientPluginAsset[] = []
  const warnings: string[] = []
  for (const file of files) {
    try {
      const opened = await openPackage(join(catalogDir, file), baseDir, cacheDir)
      const client = opened.manifest.client
      if (client === undefined) continue
      await extractPackage(opened)
      assets.push(assetFor(opened.manifest, client, opened.directory, false))
    } catch (error) {
      warnings.push(
        `Skipped plugin package "${file}": ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
  return { assets, warnings }
}

/**
 * Collect the client plugin packages configured at boot.
 *
 * @param loaded Packages resolved during boot, in config order.
 */
export function clientAssetsOf(loaded: readonly LoadedPlugin[]): ClientPluginAsset[] {
  const assets: ClientPluginAsset[] = []
  for (const item of loaded) {
    const loadedPackage = item.package
    const manifest = loadedPackage?.manifest
    const client = manifest?.client
    if (!loadedPackage || !manifest || client === undefined) continue
    assets.push(assetFor(manifest, client, loadedPackage.directory, true))
  }
  return assets
}

/**
 * Merge configured client packages with catalog packages.
 *
 * Configured packages win by name so a catalog copy never replaces the build
 * the server actually booted. Catalog packages are additional views the
 * settings screen can install on demand.
 */
export function mergeClientAssets(
  configured: readonly ClientPluginAsset[],
  available: readonly ClientPluginAsset[],
): ClientPluginAsset[] {
  const merged = new Map<string, ClientPluginAsset>()
  for (const asset of configured) merged.set(asset.name, asset)
  for (const asset of available) {
    if (!merged.has(asset.name)) merged.set(asset.name, asset)
  }
  return [...merged.values()]
}

/**
 * Validate a manifest object.
 *
 * @throws when a field is missing, malformed, names another API version, or
 * when neither a server nor a client entry is present.
 */
export function parseManifest(raw: unknown, source: string): PluginPackageManifest {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error(`Plugin package "${source}": ${MANIFEST_FILE} must be a JSON object`)
  }
  const value = raw as Record<string, unknown>

  const name = value['name']
  if (typeof name !== 'string' || !NAME_PATTERN.test(name)) {
    throw new Error(`Plugin package "${source}": "name" must match ${String(NAME_PATTERN)}`)
  }

  const version = value['version']
  if (typeof version !== 'string' || !VERSION_PATTERN.test(version)) {
    throw new Error(`Plugin package "${source}": "version" must look like 1.2.3`)
  }

  const apiVersion = value['apiVersion']
  if (apiVersion !== PACKAGE_API_VERSION) {
    throw new Error(
      `Plugin package "${source}" targets apiVersion ${String(apiVersion)}; ` +
        `this build supports ${PACKAGE_API_VERSION}`,
    )
  }

  const entry = readOptionalPath(value['entry'], 'entry', source, MODULE_PATTERN)
  const client = readOptionalPath(value['client'], 'client', source, MODULE_PATTERN)
  if (entry === undefined && client === undefined) {
    throw new Error(`Plugin package "${source}" must declare "entry", "client", or both`)
  }

  const description = value['description']
  if (description !== undefined && typeof description !== 'string') {
    throw new Error(`Plugin package "${source}": "description" must be a string`)
  }

  const manifest: PluginPackageManifest = { name, version, apiVersion: PACKAGE_API_VERSION }
  if (description !== undefined) manifest.description = description
  if (entry !== undefined) manifest.entry = entry
  if (client !== undefined) manifest.client = client
  const kind = readKind(value['kind'], source)
  if (kind !== undefined) manifest.kind = kind

  const styles = value['styles']
  if (styles !== undefined) {
    if (!Array.isArray(styles) || styles.length === 0 || styles.length > MAX_STYLES) {
      throw new Error(`Plugin package "${source}": "styles" must be an array of 1-${MAX_STYLES} paths`)
    }
    manifest.styles = styles.map((style, index) => {
      if (typeof style !== 'string' || !isSafeRelativePath(style) || !STYLE_PATTERN.test(style)) {
        throw new Error(
          `Plugin package "${source}": "styles[${index}]" must be a safe relative .css path`,
        )
      }
      return style
    })
  }

  return manifest
}

/** Read the factory from a plugin module's default export. */
export function readFactory(module: unknown, spec: string): PluginFactory {
  if (typeof module !== 'object' || module === null) {
    throw new Error(`Plugin module "${spec}" did not evaluate to a module object`)
  }
  const factory = (module as Record<string, unknown>)['default']
  if (typeof factory !== 'function') {
    throw new Error(`Plugin module "${spec}" must default-export a factory: (config) => Plugin`)
  }
  return factory as PluginFactory
}

/** Shape-check a plugin returned by a factory outside the type system. */
export function assertPlugin(value: unknown, spec: string): Plugin {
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

interface OpenedPackage {
  spec: string
  manifest: PluginPackageManifest
  entries: Record<string, Uint8Array>
  directory: string
}

/** Read and validate an archive without writing it to disk. */
async function openPackage(
  spec: string,
  baseDir: string,
  cacheDir: string,
): Promise<OpenedPackage> {
  const archivePath = resolveArchivePath(spec, baseDir)

  let archive: Buffer
  try {
    archive = await readFile(archivePath)
  } catch (error) {
    throw new Error(`Cannot read plugin package "${spec}": ${String(error)}`)
  }
  if (archive.byteLength > MAX_ARCHIVE_BYTES) {
    throw new Error(`Plugin package "${spec}" exceeds ${MAX_ARCHIVE_BYTES} bytes`)
  }

  let entries: Record<string, Uint8Array>
  try {
    entries = unzipSync(new Uint8Array(archive))
  } catch (error) {
    throw new Error(`Plugin package "${spec}" is not a readable zip archive: ${String(error)}`)
  }

  const entryNames = Object.keys(entries)
  if (entryNames.length > MAX_ENTRIES) {
    throw new Error(`Plugin package "${spec}" has more than ${MAX_ENTRIES} entries`)
  }

  const manifestBytes = entries[MANIFEST_FILE]
  if (!manifestBytes) {
    throw new Error(`Plugin package "${spec}" is missing ${MANIFEST_FILE}`)
  }
  const manifest = parseManifest(readJson(manifestBytes, spec), spec)

  const referenced = [manifest.entry, manifest.client, ...(manifest.styles ?? [])]
  for (const path of referenced) {
    if (path !== undefined && !entries[path]) {
      throw new Error(`Plugin package "${spec}" does not contain "${path}"`)
    }
  }

  return {
    spec,
    manifest,
    entries,
    directory: join(cacheDir, `${manifest.name}@${manifest.version}`),
  }
}

/** Write a validated archive into its cache directory. */
async function extractPackage(opened: OpenedPackage): Promise<void> {
  const { spec, entries, directory } = opened
  let unpackedBytes = 0
  for (const [entryPath, bytes] of Object.entries(entries)) {
    if (entryPath.endsWith('/')) continue
    if (!isSafeRelativePath(entryPath)) {
      throw new Error(`Plugin package "${spec}" contains an unsafe entry: ${entryPath}`)
    }
    unpackedBytes += bytes.byteLength
    if (unpackedBytes > MAX_UNPACKED_BYTES) {
      throw new Error(`Plugin package "${spec}" expands beyond ${MAX_UNPACKED_BYTES} bytes`)
    }
    const target = resolve(directory, entryPath)
    if (target !== directory && !target.startsWith(directory + sep)) {
      throw new Error(`Plugin package "${spec}" contains an unsafe entry: ${entryPath}`)
    }
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, bytes)
  }
}

function assetFor(
  manifest: PluginPackageManifest,
  client: string,
  directory: string,
  enabled: boolean,
): ClientPluginAsset {
  const asset: ClientPluginAsset = {
    name: manifest.name,
    version: manifest.version,
    directory,
    entry: client,
    styles: manifest.styles ?? [],
    kind: manifest.kind ?? 'panel',
    enabled,
  }
  if (manifest.description !== undefined) asset.description = manifest.description
  return asset
}

function readKind(value: unknown, source: string): PluginKind | undefined {
  if (value === undefined) return undefined
  if (value === 'view' || value === 'panel') return value
  throw new Error(`Plugin package "${source}": "kind" must be "view" or "panel"`)
}

function resolveArchivePath(spec: string, baseDir: string): string {
  if (spec.startsWith('file:')) return fileURLToPath(spec)
  return isAbsolute(spec) ? spec : resolve(baseDir, spec)
}

function readJson(bytes: Uint8Array, spec: string): unknown {
  try {
    return JSON.parse(strFromU8(bytes))
  } catch (error) {
    throw new Error(`Plugin package "${spec}": ${MANIFEST_FILE} is not valid JSON: ${String(error)}`)
  }
}

function readOptionalPath(
  value: unknown,
  field: string,
  source: string,
  pattern: RegExp,
): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !isSafeRelativePath(value) || !pattern.test(value)) {
    throw new Error(`Plugin package "${source}": "${field}" must be a safe relative module path`)
  }
  return value
}

function isSafeRelativePath(path: string): boolean {
  if (path.length === 0 || path.length > 200) return false
  if (path.startsWith('/') || path.startsWith('\\') || path.includes('\0')) return false
  if (/^[A-Za-z]:/.test(path)) return false
  return !path.split(/[\\/]/).some((segment) => segment === '..' || segment === '')
}
