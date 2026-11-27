import type { ChatMessage, Delivery, InboxEntry, Member } from './types.ts'

/** Everything a router needs to decide who else receives a message. */
export interface RouteInput {
  /** The message the sender just wrote. The sender always receives their own copy. */
  message: ChatMessage
  sender: Member
  /** Every currently connected participant, including the sender. */
  recipients: readonly Member[]
}

/**
 * Decides which additional participants receive a message, and as what.
 *
 * The server delivers the sender's own copy before calling `route`, so a router
 * only describes the extra deliveries its behavior implies: an echo reply, a
 * broadcast to everyone else, a future direct message, and so on.
 */
export interface MessageRouter {
  /** Name shown to clients, e.g. `echo`. */
  readonly name: string
  /** Returns zero or more deliveries. May be async for routers that await work. */
  route(input: RouteInput): Delivery[] | Promise<Delivery[]>
}

/** Per-participant inbox used to replay messages after a reconnect. */
export interface HistoryStore {
  /** Append one inbox entry, evicting the oldest when capacity is exceeded. */
  append(participant: string, entry: InboxEntry): void | Promise<void>
  /** Return up to `limit` most recent entries for a participant, oldest first. */
  list(participant: string, limit?: number): InboxEntry[] | Promise<InboxEntry[]>
}

/** Services a plugin can provide and consume. Extend this map to add a seam. */
export interface ServiceMap {
  history: HistoryStore
  router: MessageRouter
}

export type ServiceName = keyof ServiceMap
