import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Kernel } from '../core/kernel.ts'
import { createConsoleLogger } from '../core/logger.ts'
import { loadPlugin } from '../plugins/index.ts'
import {
  clientAssetsOf,
  discoverClientPackages,
  mergeClientAssets,
  type LoadedPlugin,
} from '../plugins/package.ts'
import { loadConfig } from './config.ts'
import { startChatServer } from './server.ts'

const CONFIG_PATH = fileURLToPath(new URL('../../echochat.config.json', import.meta.url))
const PUBLIC_DIR = fileURLToPath(new URL('../../public/', import.meta.url))

/** Boot the app: validate config, load plugins, start the server. */
async function main(): Promise<void> {
  const logger = createConsoleLogger('echochat')
  const config = await loadConfig(CONFIG_PATH)
  const baseDir = dirname(CONFIG_PATH)

  const kernel = new Kernel(logger)
  const loaded: LoadedPlugin[] = []
  for (const spec of config.plugins) {
    loaded.push(await loadPlugin(spec, config, baseDir))
  }
  for (const item of loaded) {
    if (item.plugin) await kernel.use(item.plugin)
  }
  const configuredClients = clientAssetsOf(loaded)
  const discovery = config.pluginCatalog
    ? await discoverClientPackages(resolve(baseDir, config.pluginCatalog), baseDir)
    : { assets: [], warnings: [] }
  for (const warning of discovery.warnings) logger.log('warn', warning)
  const clientPlugins = mergeClientAssets(configuredClients, discovery.assets)

  const server = await startChatServer({
    kernel,
    publicDir: PUBLIC_DIR,
    host: config.host,
    port: config.port,
    messageMaxLength: config.messageMaxLength,
    logger,
    clientPlugins,
  })
  logger.log('info', `plugins: ${config.plugins.join(', ')}`)
  logger.log(
    'info',
    `client plugins: ${clientPlugins
      .map((entry) => `${entry.name}${entry.enabled ? '' : ' (available)'}`)
      .join(', ') || 'none'}`,
  )
  logger.log('info', `open ${server.url} in your browser`)

  let shuttingDown = false
  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) return
    shuttingDown = true
    logger.log('info', `${signal} received, shutting down`)
    void (async () => {
      try {
        await server.close()
        await kernel.dispose()
        process.exitCode = 0
      } catch (error) {
        logger.log('error', `shutdown failed: ${String(error)}`)
        process.exitCode = 1
      }
    })()
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((error: unknown) => {
  console.error(`EchoChat failed to start: ${error instanceof Error ? error.message : String(error)}`)
  if (error instanceof Error && error.stack) console.error(error.stack)
  process.exitCode = 1
})
