import type { Plugin } from '../core/kernel.ts'
import { createMessage } from '../core/message.ts'
import type { Member } from '../core/types.ts'

/** Synthetic author used for every echo reply. */
export const ECHO_MEMBER: Member = { id: 'echo', name: 'Echo', kind: 'agent' }

/**
 * Router that answers every message with an echo of the same text.
 *
 * This is the default single-user behavior. Replacing this plugin with
 * `router-broadcast` in `echochat.config.json` turns the app multi-user
 * without touching the server or the client.
 */
export function createEchoRouterPlugin(): Plugin {
  return {
    name: 'router-echo',
    apply(context) {
      context.provide('router', {
        name: 'echo',
        route({ message, sender }) {
          return [
            {
              to: sender.id,
              kind: 'echo',
              message: createMessage(ECHO_MEMBER, message.text),
            },
          ]
        },
      })
    },
  }
}

/** Packaged entry point; see `pnpm pack:plugins`. */
export default createEchoRouterPlugin
