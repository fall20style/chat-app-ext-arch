import type { Plugin } from '../core/kernel.ts'
import type { HistoryStore } from '../core/services.ts'
import type { InboxEntry } from '../core/types.ts'

export interface MemoryHistoryOptions {
  /** Maximum entries kept per participant. Older entries are evicted first. */
  capacity: number
}

/** Configuration fields the packaged entry reads. */
export interface MemoryHistoryConfig {
  historyCapacity: number
}

/**
 * In-memory history provider.
 *
 * History is keyed by participant so an echo conversation and a broadcast
 * conversation replay only what that participant actually received. Entries
 * are lost when the process stops.
 */
export function createMemoryHistoryPlugin(options: MemoryHistoryOptions): Plugin {
  const capacity = options.capacity
  if (!Number.isInteger(capacity) || capacity < 1) {
    throw new Error(`history capacity must be a positive integer, received ${String(capacity)}`)
  }
  const store = new Map<string, InboxEntry[]>()

  return {
    name: 'history-memory',
    apply(context) {
      const history: HistoryStore = {
        append(participant, entry) {
          const entries = store.get(participant) ?? []
          entries.push(entry)
          if (entries.length > capacity) entries.splice(0, entries.length - capacity)
          store.set(participant, entries)
        },
        list(participant, limit = capacity) {
          const entries = store.get(participant) ?? []
          return entries.slice(Math.max(0, entries.length - limit))
        },
      }
      context.provide('history', history)
      context.effect(() => {
        store.clear()
      })
    },
  }
}

/** Packaged entry point; see `pnpm pack:plugins`. */
export default function createPlugin(config: MemoryHistoryConfig): Plugin {
  return createMemoryHistoryPlugin({ capacity: config.historyCapacity })
}
