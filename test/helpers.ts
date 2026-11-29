import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Kernel } from '../src/core/kernel.ts'
import type { Logger } from '../src/core/logger.ts'
import type { ClientFrame, ServerFrame } from '../src/core/protocol.ts'
import { loadPlugin } from '../src/plugins/index.ts'
import {
  clientAssetsOf,
  discoverClientPackages,
  mergeClientAssets,
  type LoadedPlugin,
} from '../src/plugins/package.ts'
import type { ChatConfig } from '../src/server/config.ts'
import { startChatServer, type RunningChatServer } from '../src/server/server.ts'

const TEST_DIR = fileURLToPath(new URL('.', import.meta.url))
const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url))

/** Logger that keeps test output quiet. */
export const silentLogger: Logger = { log() {} }

/** Config with test-friendly limits; override per test. */
export function testConfig(overrides: Partial<ChatConfig> = {}): ChatConfig {
  return {
    host: '127.0.0.1',
    port: 0,
    plugins: ['history-memory', 'router-echo'],
    historyCapacity: 50,
    messageMaxLength: 40,
    ...overrides,
  }
}

/** A running app plus its kernel, wired exactly like production boot. */
export interface TestApp {
  server: RunningChatServer
  kernel: Kernel
  close(): Promise<void>
}

/** Boot the real server on an ephemeral port using the configured plugins. */
export async function startTestApp(config: ChatConfig, baseDir = TEST_DIR): Promise<TestApp> {
  const kernel = new Kernel(silentLogger)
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
  const server = await startChatServer({
    kernel,
    publicDir: PUBLIC_DIR,
    host: config.host,
    port: config.port,
    messageMaxLength: config.messageMaxLength,
    logger: silentLogger,
    clientPlugins: mergeClientAssets(configuredClients, discovery.assets),
  })
  return {
    server,
    kernel,
    async close() {
      await server.close()
      await kernel.dispose()
    },
  }
}

type FrameOf<T extends ServerFrame['type']> = Extract<ServerFrame, { type: T }>

/** WebSocket client with an ordered frame queue and typed waits. */
export class TestClient {
  readonly #socket: WebSocket
  readonly #inbox: ServerFrame[] = []
  readonly #waiters: Array<(frame: ServerFrame) => void> = []

  private constructor(socket: WebSocket) {
    this.#socket = socket
    socket.addEventListener('message', (event) => {
      const frame = JSON.parse(String(event.data)) as ServerFrame
      const waiter = this.#waiters.shift()
      if (waiter) waiter(frame)
      else this.#inbox.push(frame)
    })
  }

  /** Connect with a stable participant id so history survives reconnects. */
  static async connect(
    baseUrl: string,
    identity: { participant: string; name: string },
  ): Promise<TestClient> {
    const query = new URLSearchParams({ participant: identity.participant, name: identity.name })
    const url = `${baseUrl.replace(/^http/, 'ws')}/ws?${query.toString()}`
    const socket = new WebSocket(url)
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true })
      socket.addEventListener('error', () => reject(new Error('websocket failed to open')), {
        once: true,
      })
    })
    return new TestClient(socket)
  }

  /** Send one client frame. */
  send(frame: ClientFrame): void {
    this.#socket.send(JSON.stringify(frame))
  }

  /** Read the next frame, failing after `timeoutMs`. */
  next(timeoutMs = 2_000): Promise<ServerFrame> {
    const queued = this.#inbox.shift()
    if (queued) return Promise.resolve(queued)
    return new Promise<ServerFrame>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>
      const waiter = (frame: ServerFrame): void => {
        clearTimeout(timer)
        resolve(frame)
      }
      timer = setTimeout(() => {
        const index = this.#waiters.indexOf(waiter)
        if (index >= 0) this.#waiters.splice(index, 1)
        reject(new Error(`timed out after ${timeoutMs}ms waiting for a server frame`))
      }, timeoutMs)
      this.#waiters.push(waiter)
    })
  }

  /** Read frames until one of `type` arrives; other frames are discarded. */
  async nextOf<T extends ServerFrame['type']>(type: T, timeoutMs?: number): Promise<FrameOf<T>> {
    for (;;) {
      const frame = await this.next(timeoutMs)
      if (frame.type === type) return frame as FrameOf<T>
    }
  }

  /** Close the socket and wait for the close handshake. */
  async close(): Promise<void> {
    if (this.#socket.readyState === WebSocket.CLOSED) return
    await new Promise<void>((resolve) => {
      this.#socket.addEventListener('close', () => resolve(), { once: true })
      this.#socket.close()
    })
  }
}
