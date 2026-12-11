import type { Conversation } from './types.js'

/**
 * The sidebar lists conversations in two blocks (MGM-173): a direct chat has
 * one bot, a group has two or more. The block follows the number of bots, not
 * the kind saved with the conversation.
 */
export type ConversationSection = 'directs' | 'groups'

/** The blocks in sidebar order: groups first, then direct chats. */
export const CONVERSATION_SECTIONS: readonly ConversationSection[] = ['groups', 'directs']

export type ConversationSections = Record<ConversationSection, Conversation[]>

/** Bots in a conversation: its members other than the owner. */
function botCount(c: Conversation): number {
  return new Set(c.memberIds.filter((id) => id !== 'user')).size
}

/**
 * The block that lists the conversation. Only a chat with exactly one bot is a
 * direct chat; a group whose bots were all removed stays with the groups.
 */
export function sectionOf(c: Conversation): ConversationSection {
  return botCount(c) === 1 ? 'directs' : 'groups'
}

/**
 * The name a group shows in the interface, channel-style: "#" plus the name in
 * lowercase with hyphens instead of spaces ("Launch room" → "#launch-room").
 */
export function channelName(name: string): string {
  return `#${name.trim().toLowerCase().replace(/\s+/g, '-')}`
}

/** Split conversations into their blocks, keeping the given order inside each. */
export function splitIntoSections(conversations: Conversation[]): ConversationSections {
  const sections: ConversationSections = { directs: [], groups: [] }
  for (const c of conversations) sections[sectionOf(c)].push(c)
  return sections
}
