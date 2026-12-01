import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { WebSocket, WebSocketServer, type RawData } from 'ws'
import type { Kernel } from '../core/kernel.ts'
import type { Logger } from '../core/logger.ts'
import { createMessage } from '../core/message.ts'
import {
  parseClientFrame,
  ProtocolError,
  type ClientFrame,
  type ServerFrame,
} from '../core/protocol.ts'
import type { HistoryStore, MessageRouter } from '../core/services.ts'
import type { InboxEntry, Member } from '../core/types.ts'
import type { ClientPluginAsset } from '../plugins/package.ts'

export interface ChatServerOptions {
  kernel: Kernel
  /** Directory holding `index.html`, `app.js`, and `styles.css`. */
  publicDir: string
  host: string
  /** `0` binds an ephemeral port, which tests use. */
  port: number
  messageMaxLength: number
  logger: Logger
  /** Client plugin packages to expose under `/plugins/`. */
  clientPlugins?: readonly ClientPluginAsset[]
}

/** A started server; `close` releases the port and all connections. */
export interface RunningChatServer {
  /** Base HTTP URL, e.g. `http://127.0.0.1:4310`. */
  readonly url: string
  close(): Promise<void>
}

interface Session {
  readonly id: string
  readonly member: Member
  readonly socket: WebSocket
  alive: boolean
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
}

const CLIENT_PLUGIN_ROUTE = '/plugins/'
const HEARTBEAT_MS = 30_000
const NAME_MAX_LENGTH = 24
const PARTICIPANT_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/

/**
 * Start the EchoChat HTTP + WebSocket server.
 *
 * The server owns connections and inboxes. Message routing itself is delegated
 * to the `router` service, so swapping that plugin changes who receives what
 * without touching this file.
 */
export async function startChatServer(options: ChatServerOptions): Promise<RunningChatServer> {
  const { kernel, logger } = options
  const history: HistoryStore = kernel.get('history')
  const router: MessageRouter = kernel.get('router')
  const sessions = new Map<string, Session>()
  const publicDir = resolve(options.publicDir)
  const clientPlugins = options.clientPlugins ?? []
  const clientPluginIndex = JSON.stringify(
    clientPlugins.map((asset) => ({
      name: asset.name,
      version: asset.version,
      description: asset.description,
      module: `${CLIENT_PLUGIN_ROUTE}${asset.name}@${asset.version}/${asset.entry}`,
      styles: asset.styles.map(
        (style) => `${CLIENT_PLUGIN_ROUTE}${asset.name}@${asset.version}/${style}`,
      ),
      kind: asset.kind,
      enabled: asset.enabled,
    })),
  )

  const httpServer = createServer((request, response) => {
    void serveStatic(request, response)
  })
  const webSockets = new WebSocketServer({ noServer: true })

  httpServer.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    if (url.pathname !== '/ws') {
      socket.destroy()
      return
    }
    webSockets.handleUpgrade(request, socket, head, (webSocket) => {
      webSockets.emit('connection', webSocket, request)
    })
  })

  webSockets.on('connection', (socket, request) => {
    handleConnection(socket, request)
  })

  function members(): Member[] {
    return [...sessions.values()].map((session) => session.member)
  }

  function send(socket: WebSocket, frame: ServerFrame): void {
    if (socket.readyState !== WebSocket.OPEN) return
    socket.send(JSON.stringify(frame))
  }

  function sendError(session: Session, code: ProtocolError['code'], message: string): void {
    send(session.socket, { type: 'error', code, message })
  }

  function broadcastMembers(): void {
    const frame: ServerFrame = { type: 'members', members: members() }
    for (const session of sessions.values()) send(session.socket, frame)
  }

  async function greet(session: Session): Promise<void> {
    send(session.socket, {
      type: 'hello',
      self: session.member,
      router: router.name,
      members: members(),
      history: await history.list(session.id),
      limits: { maxTextLength: options.messageMaxLength },
    })
  }

  function handleConnection(socket: WebSocket, request: IncomingMessage): void {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const id = sanitizeParticipant(url.searchParams.get('participant')) ?? randomUUID()
    const name = sanitizeName(url.searchParams.get('name'))

    const previous = sessions.get(id)
    if (previous) {
      sessions.delete(id)
      previous.socket.close(4001, 'replaced by a newer connection')
    }

    const session: Session = {
      id,
      member: { id, name, kind: 'human' },
      socket,
      alive: true,
    }
    sessions.set(id, session)
    logger.log('info', `connected: ${name} (${id})`)

    socket.on('pong', () => {
      session.alive = true
    })
    socket.on('message', (data: RawData) => {
      void receive(session, data)
    })
    socket.on('close', () => {
      if (sessions.get(id) !== session) return
      sessions.delete(id)
      logger.log('info', `disconnected: ${name} (${id})`)
      broadcastMembers()
    })

    void greet(session)
      .catch((error: unknown) => {
        logger.log('error', `failed to greet ${id}: ${String(error)}`)
      })
      .finally(() => {
        broadcastMembers()
      })
  }

  async function receive(session: Session, data: RawData): Promise<void> {
    let frame: ClientFrame
    try {
      frame = parseClientFrame(data.toString(), { maxTextLength: options.messageMaxLength })
    } catch (error) {
      if (error instanceof ProtocolError) {
        sendError(session, error.code, error.message)
      } else {
        logger.log('error', `unreadable frame from ${session.id}: ${String(error)}`)
        sendError(session, 'invalid_frame', '메시지를 읽을 수 없습니다.')
      }
      return
    }
    try {
      await dispatch(session, frame)
    } catch (error) {
      logger.log('error', `routing failed for ${session.id}: ${String(error)}`)
      sendError(session, 'route_failed', '메시지를 전달하지 못했습니다. 잠시 후 다시 시도해 주세요.')
    }
  }

  async function dispatch(session: Session, frame: ClientFrame): Promise<void> {
    const message = createMessage(session.member, frame.text)
    const own: InboxEntry = { kind: 'self', message }
    await history.append(session.id, own)
    send(session.socket, { type: 'message', ...own })

    const deliveries = await router.route({
      message,
      sender: session.member,
      recipients: members(),
    })

    for (const delivery of deliveries) {
      const entry: InboxEntry = { kind: delivery.kind, message: delivery.message }
      // Record first so a participant who disconnects mid-delivery still sees
      // it after reconnecting.
      await history.append(delivery.to, entry)
      const target = sessions.get(delivery.to)
      if (target) send(target.socket, { type: 'message', ...entry })
    }
  }

  async function serveStatic(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { allow: 'GET, HEAD' }).end()
      return
    }

    let pathname: string
    try {
      const url = new URL(request.url ?? '/', 'http://localhost')
      pathname = decodeURIComponent(url.pathname)
    } catch {
      respondText(response, 400, 'Bad request')
      return
    }

    if (pathname === `${CLIENT_PLUGIN_ROUTE}index.json`) {
      respondJson(request, response, clientPluginIndex)
      return
    }
    if (pathname.startsWith(CLIENT_PLUGIN_ROUTE)) {
      await serveClientPluginFile(request, response, pathname)
      return
    }

    const relative = pathname === '/' ? 'index.html' : pathname.slice(1)
    const target = resolve(publicDir, relative)
    if (target !== publicDir && !target.startsWith(publicDir + sep)) {
      respondText(response, 403, 'Forbidden')
      return
    }
    await sendFile(request, response, target)
  }

  async function serveClientPluginFile(
    request: IncomingMessage,
    response: ServerResponse,
    pathname: string,
  ): Promise<void> {
    const rest = pathname.slice(CLIENT_PLUGIN_ROUTE.length)
    const separator = rest.indexOf('/')
    if (separator <= 0 || separator === rest.length - 1) {
      respondText(response, 404, 'Not found')
      return
    }

    const id = rest.slice(0, separator)
    const relative = rest.slice(separator + 1)
    const asset = clientPlugins.find(
      (candidate) => `${candidate.name}@${candidate.version}` === id,
    )
    if (!asset) {
      respondText(response, 404, 'Not found')
      return
    }

    const target = resolve(asset.directory, relative)
    if (target !== asset.directory && !target.startsWith(asset.directory + sep)) {
      respondText(response, 403, 'Forbidden')
      return
    }
    await sendFile(request, response, target)
  }

  async function sendFile(
    request: IncomingMessage,
    response: ServerResponse,
    target: string,
  ): Promise<void> {
    let body: Buffer
    try {
      body = await readFile(target)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'EISDIR') {
        logger.log('warn', `file read failed for ${target}: ${String(error)}`)
      }
      respondText(response, 404, 'Not found')
      return
    }

    response.writeHead(200, {
      'content-type': MIME_TYPES[extname(target)] ?? 'application/octet-stream',
      'content-length': body.byteLength,
      'cache-control': 'no-store',
    })
    response.end(request.method === 'HEAD' ? undefined : body)
  }

  const heartbeat = setInterval(() => {
    for (const session of sessions.values()) {
      if (!session.alive) {
        logger.log('warn', `dropping unresponsive connection: ${session.id}`)
        session.socket.terminate()
        continue
      }
      session.alive = false
      session.socket.ping()
    }
  }, HEARTBEAT_MS)
  heartbeat.unref()

  await new Promise<void>((resolveListen, rejectListen) => {
    httpServer.once('error', rejectListen)
    httpServer.listen(options.port, options.host, () => {
      httpServer.off('error', rejectListen)
      resolveListen()
    })
  })

  const address = httpServer.address()
  if (address === null || typeof address === 'string') {
    await close()
    throw new Error('server did not report a TCP address')
  }
  const url = `http://${options.host}:${address.port}`
  logger.log('info', `listening on ${url} (router: ${router.name})`)

  let closing: Promise<void> | undefined

  function close(): Promise<void> {
    closing ??= (async () => {
      clearInterval(heartbeat)
      for (const session of sessions.values()) session.socket.terminate()
      sessions.clear()
      await new Promise<void>((resolveClose) => webSockets.close(() => resolveClose()))
      await new Promise<void>((resolveClose, rejectClose) => {
        httpServer.close((error) => (error ? rejectClose(error) : resolveClose()))
        httpServer.closeAllConnections()
      })
      logger.log('info', 'server closed')
    })()
    return closing
  }

  return { url, close }
}

function respondText(response: ServerResponse, status: number, text: string): void {
  response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }).end(text)
}

function respondJson(request: IncomingMessage, response: ServerResponse, body: string): void {
  response.writeHead(200, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  response.end(request.method === 'HEAD' ? undefined : body)
}

function sanitizeParticipant(value: string | null): string | undefined {
  return value !== null && PARTICIPANT_ID_PATTERN.test(value) ? value : undefined
}

function sanitizeName(value: string | null): string {
  const cleaned = (value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (cleaned.length === 0) return '나'
  return cleaned.slice(0, NAME_MAX_LENGTH)
}
