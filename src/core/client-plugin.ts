import type { InboxEntry, Member } from './types.ts'

/** Side of the chat card a panel can dock to. */
export type PanelSide = 'left' | 'right'

/** A docked panel contributed by a client plugin. */
export interface PanelOptions {
  /** Unique panel id; also the key for the remembered dock side. */
  id: string
  title: string
  /** Initial side; a remembered choice wins over this value. */
  side?: PanelSide
  /** Draws the panel body. Return a cleanup function to release subscriptions. */
  render(body: HTMLElement): void | (() => void)
}

/** Handle for moving or removing a mounted panel. */
export interface PanelHandle {
  setSide(side: PanelSide): void
  remove(): void
}

/** The main chat area contributed by a client plugin. */
export interface ViewOptions {
  /** Unique view id; reported when another view is already mounted. */
  id: string
  /** Draws the main chat area. Return a cleanup function to release subscriptions. */
  render(body: HTMLElement): void | (() => void)
}

/** Handle for removing the mounted chat view. */
export interface ViewHandle {
  remove(): void
}

/** What a client plugin may use while it is installed. */
export interface ChatClientApi {
  /** The current participant, once the server greeted this connection. */
  getSelf(): Member | null
  /** Participants currently connected, including the current one. */
  getMembers(): readonly Member[]
  /** Subscribe to participant changes; returns an unsubscribe function. */
  onMembers(listener: (members: readonly Member[]) => void): () => void
  /** Add a panel docked to the left or right of the chat card. */
  mountPanel(options: PanelOptions): PanelHandle
  /** Messages this participant received, oldest first. */
  getMessages(): readonly InboxEntry[]
  /** Subscribe to inbox changes, including history replay; returns an unsubscribe function. */
  onMessages(listener: (messages: readonly InboxEntry[]) => void): () => void
  /** Send one message; false when disconnected, empty, or over the configured limit. */
  sendMessage(text: string): boolean
  /** True while the server connection is open. */
  isConnected(): boolean
  /** Subscribe to connection changes; returns an unsubscribe function. */
  onConnection(listener: (connected: boolean) => void): () => void
  /** Longest text the server accepts for one message. */
  getMaxTextLength(): number
  /** Mount the main chat view; only one view may be active at a time. */
  mountView(options: ViewOptions): ViewHandle
}

/**
 * Default export contract for `client.mjs` in a plugin package.
 *
 * Return a cleanup function to release work not registered through the API.
 * Panels and member subscriptions created through the API are removed on
 * unload automatically.
 */
export type ClientPluginInstall = (api: ChatClientApi) => void | (() => void)
