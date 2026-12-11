import { useCallback, useState } from 'react'
import { orderConversations } from '../../shared/conversationOrder'
import { CONVERSATION_SECTIONS, splitIntoSections, type ConversationSection, type ConversationSections } from '../../shared/conversationSections'
import type { Conversation, Team } from '../../shared/types'
import { conversationTitle } from './people'

export interface SidebarList extends ConversationSections {
  /** Hidden chats are listed apart, behind their own toggle. */
  hidden: Conversation[]
}

/**
 * What the sidebar lists for a filter: every conversation ordered by its
 * latest activity, narrowed to titles matching the filter, and split into the
 * "Groups" and "Directs" blocks.
 */
export function sidebarList(conversations: Conversation[], team: Team, query: string): SidebarList {
  const needle = query.trim().toLowerCase()
  const matches = orderConversations(conversations, team).filter((c) => conversationTitle(team, c).toLowerCase().includes(needle))
  return { ...splitIntoSections(matches.filter((c) => !c.hidden)), hidden: matches.filter((c) => c.hidden) }
}

/* ---------- collapsed blocks ---------- */

const COLLAPSED_KEY = 'ogb.sidebarSections'

/** Which blocks the user has collapsed. Both start expanded. */
export type CollapsedSections = Record<ConversationSection, boolean>

export function loadCollapsedSections(): CollapsedSections {
  const collapsed: CollapsedSections = { groups: false, directs: false }
  let stored: unknown
  try {
    stored = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '{}')
  } catch {
    // No storage, or an unreadable value: everything starts expanded.
  }
  if (stored && typeof stored === 'object') {
    for (const id of CONVERSATION_SECTIONS) if ((stored as Record<string, unknown>)[id] === true) collapsed[id] = true
  }
  return collapsed
}

export function saveCollapsedSections(collapsed: CollapsedSections): void {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify(collapsed))
  } catch {
    // Storage may be unavailable: the choice still holds for this session.
  }
}

/** Which blocks are collapsed: restored from storage when the app opens, saved on every toggle. */
export function useCollapsedSections(): [CollapsedSections, (id: ConversationSection) => void] {
  const [collapsed, setCollapsed] = useState<CollapsedSections>(loadCollapsedSections)
  const toggle = useCallback(
    (id: ConversationSection) => {
      const next = { ...collapsed, [id]: !collapsed[id] }
      setCollapsed(next)
      saveCollapsedSections(next)
    },
    [collapsed],
  )
  return [collapsed, toggle]
}
