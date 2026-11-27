import type { Plugin } from '../../src/core/kernel.ts'
import { createMessage } from '../../src/core/message.ts'
import type { Member } from '../../src/core/types.ts'

const SHOUT: Member = { id: 'shout', name: 'Shout', kind: 'agent' }

/** External plugin fixture: echoes every message in upper case. */
export default function createShoutRouter(): Plugin {
  return {
    name: 'router-shout',
    apply(context) {
      context.provide('router', {
        name: 'shout',
        route({ message, sender }) {
          return [
            {
              to: sender.id,
              kind: 'echo',
              message: createMessage(SHOUT, message.text.toUpperCase()),
            },
          ]
        },
      })
    },
  }
}
