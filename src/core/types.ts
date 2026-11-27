/** A chat participant or a synthetic author such as the echo agent. */
export interface Member {
  /** Stable participant id; survives reconnects so history can be replayed. */
  id: string
  /** Display name shown in the member list and on incoming messages. */
  name: string
  /** `agent` marks authors that are not humans, such as the echo reply. */
  kind: 'human' | 'agent'
}

/** One message as stored and delivered by the server. */
export interface ChatMessage {
  id: string
  author: Member
  text: string
  /** ISO-8601 timestamp. */
  sentAt: string
}

/** How a message reached a participant. */
export type DeliveryKind = 'echo' | 'broadcast' | 'direct'

/** How a message sits in a participant's inbox, including their own copy. */
export type InboxKind = 'self' | DeliveryKind

/** One inbox item: a message plus the reason this participant received it. */
export interface InboxEntry {
  kind: InboxKind
  message: ChatMessage
}

/** One additional delivery a router asks the server to make. */
export interface Delivery {
  /** Participant id that should receive the message. */
  to: string
  kind: DeliveryKind
  message: ChatMessage
}
