import type { Plugin } from '../core/kernel.ts'

/**
 * Router that fans every message out to all other connected participants.
 *
 * Included to prove the seam: swapping `router-echo` for this plugin in
 * `echochat.config.json` makes the same server multi-user.
 */
export function createBroadcastRouterPlugin(): Plugin {
  return {
    name: 'router-broadcast',
    apply(context) {
      context.provide('router', {
        name: 'broadcast',
        route({ message, sender, recipients }) {
          return recipients
            .filter((member) => member.id !== sender.id)
            .map((member) => ({ to: member.id, kind: 'broadcast' as const, message }))
        },
      })
    },
  }
}

/** Packaged entry point; see `pnpm pack:plugins`. */
export default createBroadcastRouterPlugin
