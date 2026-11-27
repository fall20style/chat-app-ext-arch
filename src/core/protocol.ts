import type { ChatMessage, InboxEntry, Member } from './types.ts'

/** What the browser sends to the server. */
export type ClientFrame = { type: 'send'; text: string }

/** Failure codes the browser can localize. */
export type ErrorCode = 'invalid_frame' | 'message_rejected' | 'route_failed'

/** What the server sends to the browser. */
export type ServerFrame =
  | {
      type: 'hello'
      self: Member
      /** Name of the active router plugin, shown in the UI. */
      router: string
      members: Member[]
      history: InboxEntry[]
      limits: { maxTextLength: number }
    }
  | { type: 'message'; kind: InboxEntry['kind']; message: ChatMessage }
  | { type: 'members'; members: Member[] }
  | { type: 'error'; code: ErrorCode; message: string }

/** Client-side input limits enforced at the WebSocket boundary. */
export interface FrameLimits {
  maxTextLength: number
}

/** Rejected client frame. */
export class ProtocolError extends Error {
  readonly code: ErrorCode

  /** @param code Stable failure code sent back to the client. */
  constructor(code: ErrorCode, message: string) {
    super(message)
    this.name = 'ProtocolError'
    this.code = code
  }
}

/**
 * Validate one raw WebSocket frame from a client.
 *
 * @throws {ProtocolError} when the frame is not JSON, not an object, has an
 * unknown type, or carries text outside the accepted length.
 */
export function parseClientFrame(raw: string, limits: FrameLimits): ClientFrame {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new ProtocolError('invalid_frame', '메시지 형식을 읽을 수 없습니다.')
  }
  if (typeof value !== 'object' || value === null) {
    throw new ProtocolError('invalid_frame', '메시지 형식이 올바르지 않습니다.')
  }
  const frame = value as Record<string, unknown>
  if (frame['type'] !== 'send') {
    throw new ProtocolError('invalid_frame', `지원하지 않는 요청입니다: ${String(frame['type'])}`)
  }
  const text = frame['text']
  if (typeof text !== 'string') {
    throw new ProtocolError('message_rejected', '메시지 내용이 문자열이어야 합니다.')
  }
  const trimmed = text.trim()
  if (trimmed.length === 0) {
    throw new ProtocolError('message_rejected', '빈 메시지는 보낼 수 없습니다.')
  }
  if (trimmed.length > limits.maxTextLength) {
    throw new ProtocolError(
      'message_rejected',
      `메시지는 ${limits.maxTextLength}자까지 보낼 수 있습니다.`,
    )
  }
  return { type: 'send', text: trimmed }
}
