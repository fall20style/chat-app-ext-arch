import type { Member } from './types.ts'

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
}

/**
 * Default export contract for `client.mjs` in a plugin package.
 *
 * Return a cleanup function to release work not registered through the API.
 * Panels and member subscriptions created through the API are removed on
 * unload automatically.
 */
export type ClientPluginInstall = (api: ChatClientApi) => void | (() => void)
