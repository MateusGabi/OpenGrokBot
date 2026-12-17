import type { Conversation, Message, Team } from './types.js'
import { findMentions } from './mentions.js'

type ReplyTo = NonNullable<Message['replyTo']>

/**
 * Who may read a group reply in full (MGM-279): the owner, the author of the message
 * being replied to, and everyone mentioned with `@` in the reply. A DM keeps today's
 * behavior, so it has no restricted audience.
 */
export function replyReaders(team: Team, conversation: Conversation, replyTo: ReplyTo, text: string): string[] | undefined {
  if (conversation.kind !== 'group') return undefined
  const members = team.agents.filter((a) => conversation.memberIds.includes(a.id))
  const readers = new Set<string>(['user'])
  if (replyTo.authorId !== 'user' && conversation.memberIds.includes(replyTo.authorId)) readers.add(replyTo.authorId)
  for (const agent of findMentions(text, members)) readers.add(agent.id)
  return [...readers]
}

/**
 * A restricted message is readable by its author and by the members in `visibleTo`.
 * Messages without `visibleTo` are ordinary group messages, readable by everyone.
 */
export function canRead(message: Message, agentId: string): boolean {
  return !message.visibleTo || message.authorId === agentId || message.visibleTo.includes(agentId)
}
