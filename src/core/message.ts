import { randomUUID } from 'node:crypto'
import type { ChatMessage, Member } from './types.ts'

/** Build a server-authored message with a fresh id and timestamp. */
export function createMessage(author: Member, text: string): ChatMessage {
  return { id: randomUUID(), author, text, sentAt: new Date().toISOString() }
}
