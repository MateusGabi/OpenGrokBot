/// <reference types="node" />
import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createElement, type ComponentProps, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ConversationSection } from '../../../shared/conversationSections'
import type { Conversation, Team } from '../../../shared/types'
import { conversationTitle } from '../people'
import { loadCollapsedSections, saveCollapsedSections, sidebarList, useCollapsedSections } from '../sidebar'
import { markUnread } from '../unread'
import { SectionHeader, Sidebar } from './Sidebar'

const team = {
  company: 'Acme',
  owner: { id: 'user', name: 'Owner', title: 'Founder' },
  agents: [
    { id: 'ana', name: 'Ana', role: 'Engineer', color: '#2f7ef5', shape: 'blob', muted: false },
    { id: 'bo', name: 'Bo', role: 'Designer', color: '#f59e0b', shape: 'round', muted: false },
    { id: 'cia', name: 'Cia', role: 'PM', color: '#22c55e', shape: 'hex', muted: false },
  ],
} as unknown as Team

/** A chat with one reply from its first bot, sent at `repliedAt`. */
function chat(id: string, kind: 'dm' | 'group', name: string, bots: string[], repliedAt?: number): Conversation {
  return {
    id,
    kind,
    name,
    memberIds: ['user', ...bots],
    sessions: {},
    messages: repliedAt === undefined ? [] : [{ id: `${id}-reply`, conversationId: id, authorId: bots[0] ?? 'user', text: 'hello', createdAt: repliedAt, status: 'done' }],
  }
}

/**
 * Six chats in no particular order. Titles are "Name | Role" for a direct chat
 * and the group name for a group; the number is when its last reply arrived.
 *
 *   dm-bo      300   dm-cia     200   dm-ana    100   g-solo      —   ← one bot each
 *   g-ana-bo    50   g-quiet     —                              ← two bots each
 */
const roster: Conversation[] = [
  chat('dm-ana', 'dm', '', ['ana'], 100),
  chat('g-ana-bo', 'group', 'Ana and Bo', ['ana', 'bo'], 50),
  chat('dm-bo', 'dm', '', ['bo'], 300),
  chat('g-quiet', 'group', 'Quiet room', ['bo', 'cia']),
  chat('dm-cia', 'dm', '', ['cia'], 200),
  chat('g-solo', 'group', 'Solo project', ['ana']),
]

const ids = (list: Conversation[]) => list.map((c) => c.id)

/** The browser's localStorage, which Node does not have. Values survive between "app opens" inside a test. */
function installStorage(t: TestContext, initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  let broken = false
  const storage = {
    getItem: (key: string): string | null => {
      if (broken) throw new Error('SecurityError: storage is denied')
      return data.get(key) ?? null
    },
    setItem: (key: string, value: string): void => {
      if (broken) throw new Error('SecurityError: storage is denied')
      data.set(key, value)
    },
    break: (): void => {
      broken = true
    },
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete (globalThis as { localStorage?: unknown }).localStorage
  })
  return storage
}

type Props = ComponentProps<typeof Sidebar>

function render(overrides: Partial<Props> = {}): string {
  return renderToStaticMarkup(
    createElement(Sidebar, {
      team,
      conversations: roster,
      activeId: '',
      busy: new Set<string>(),
      working: new Map(),
      approvals: [],
      readTick: 0,
      tasks: [],
      onSelect: () => {},
      onMenu: () => {},
      onSettings: () => {},
      onNewChat: () => {},
      onSearch: () => {},
      onOpenTask: () => {},
      theme: 'dark',
      onToggleTheme: () => {},
      ...overrides,
    }),
  )
}

/** Markup of each block, Groups first: from its header up to the next header or the end of the list. */
function blocks(html: string): [groups: string, directs: string] {
  const start = html.indexOf('<nav class="conversation-list">')
  const end = html.indexOf('</nav>')
  assert.ok(start >= 0 && end > start, 'expected the conversation list')
  const parts = html.slice(start, end).split('class="section-toggle"')
  const [lead, first, last] = parts
  assert.equal(parts.length, 3, 'expected a Groups block and a Directs block')
  assert.ok(lead !== undefined && first !== undefined && last !== undefined, 'expected both block headers')
  assert.match(lead, /^<nav class="conversation-list"><button type="button" $/, 'the list opens with the first block header')
  assert.match(first, /class="section-label">Groups</)
  assert.match(last, /class="section-label">Directs</)
  return [first, last]
}

function countOf(block: string): number {
  const match = block.match(/class="section-count">(\d+)</)
  assert.ok(match, 'expected the block header to show how many chats it holds')
  return Number(match[1])
}

/** Titles of the chats listed inside a block, top to bottom. */
function rowsOf(block: string): string[] {
  return [...block.matchAll(/class="conversation-title">([^<]*)</g)].map((m) => m[1] ?? '')
}

/** One app session using the real hook. `click` collapses or expands that block, as its header would. */
function openApp(click?: ConversationSection): string {
  let clicked = false
  function App() {
    const [collapsed, toggle] = useCollapsedSections()
    if (click && !clicked) {
      clicked = true
      toggle(click)
    }
    return createElement('p', { 'data-directs': String(collapsed.directs), 'data-groups': String(collapsed.groups) })
  }
  return renderToStaticMarkup(createElement(App))
}

/* ---------- what the list shows ---------- */

test('each block lists its chats by the latest activity', () => {
  const list = sidebarList(roster, team, '')
  assert.deepEqual(ids(list.directs), ['dm-bo', 'dm-cia', 'dm-ana', 'g-solo'])
  assert.deepEqual(ids(list.groups), ['g-ana-bo', 'g-quiet'])
})

test('the filter narrows both blocks and keeps their order', () => {
  // "a" matches "Cia | PM", "Ana | Engineer" and the group listed as "#ana-and-bo", nothing else.
  const list = sidebarList(roster, team, 'a')
  assert.deepEqual(ids(list.directs), ['dm-cia', 'dm-ana'])
  assert.deepEqual(ids(list.groups), ['g-ana-bo'])
})

test('the filter ignores case and surrounding whitespace', () => {
  const list = sidebarList(roster, team, '  ANA ')
  assert.deepEqual(ids(list.directs), ['dm-ana'])
  assert.deepEqual(ids(list.groups), ['g-ana-bo'])
})

test('hidden chats are left out of both blocks', () => {
  const secret = { ...chat('g-secret', 'group', 'Secret', ['ana', 'bo'], 400), hidden: true }
  const list = sidebarList([...roster, secret], team, '')
  assert.deepEqual(ids(list.groups), ['g-ana-bo', 'g-quiet'])
  assert.deepEqual(ids(list.hidden), ['g-secret'])
})

/* ---------- how the sidebar renders it ---------- */

test('the sidebar shows a Groups block and a Directs block, each with its count', (t) => {
  installStorage(t)
  const [groups, directs] = blocks(render())
  assert.equal(countOf(groups), 2)
  assert.equal(countOf(directs), 4)
})

test('Groups is listed above Directs', (t) => {
  installStorage(t)
  const html = render()
  assert.ok(html.indexOf('class="section-label">Groups<') < html.indexOf('class="section-label">Directs<'), 'groups come first in the sidebar')
})

test('a one-bot chat sits under Directs and a chat with two or more bots under Groups', (t) => {
  installStorage(t)
  const [groups, directs] = blocks(render())
  assert.deepEqual(rowsOf(directs), ['Bo | Designer', 'Cia | PM', 'Ana | Engineer', 'Solo project'])
  assert.deepEqual(rowsOf(groups), ['#ana-and-bo', '#quiet-room'])
})

test('groups read as channels, while a chat with one bot keeps its person label', () => {
  assert.equal(conversationTitle(team, chat('group', 'group', 'Team', ['ana', 'bo'])), '#team', 'the main group shows its channel, not the list of members')
  assert.equal(conversationTitle(team, chat('g-launch', 'group', 'Launch room', ['ana', 'bo'])), '#launch-room')
  assert.equal(conversationTitle(team, chat('g-solo', 'group', 'Solo project', ['ana'])), 'Solo project', 'one bot is a direct chat, not a channel')
  assert.equal(conversationTitle(team, chat('dm-ana', 'dm', '', ['ana'])), 'Ana | Engineer')
})

test('the block counts add up to the chats listed', (t) => {
  installStorage(t)
  const parts = blocks(render())
  for (const block of parts) assert.equal(countOf(block), rowsOf(block).length, 'a block counts exactly the chats it lists')
  assert.equal(parts.reduce((sum, block) => sum + countOf(block), 0), roster.length)
})

test('unread badges and the open conversation keep their state inside the blocks', (t) => {
  installStorage(t)
  for (const c of roster) markUnread(c.id) // a chat only counts as unread when a marker says so (MGM-268)
  const [groups, directs] = blocks(render({ activeId: 'g-ana-bo' }))
  assert.match(groups, /class="conversation is-active"/, 'the open chat stays highlighted under Groups')
  assert.doesNotMatch(groups, /class="unread"/, 'the open chat shows no unread badge')
  assert.equal(directs.split('class="unread">1</').length - 1, 3, 'each direct chat with an unread reply keeps its badge')
})

test('hidden chats stay out of both blocks and keep their own toggle', (t) => {
  installStorage(t)
  const secret = { ...chat('g-secret', 'group', 'Secret', ['ana', 'bo'], 400), hidden: true }
  const [groups, directs] = blocks(render({ conversations: [...roster, secret] }))
  assert.doesNotMatch(groups, /secret/i, 'a hidden chat is not listed in a block')
  assert.doesNotMatch(directs, /secret/i)
  assert.equal(countOf(groups), 2, 'nor is it counted')
  assert.match(directs, /class="hidden-toggle">Show 1 hidden chat</, 'hidden chats keep their own toggle after the last block')
})

/* ---------- collapsing a block ---------- */

test('clicking a block header toggles that block', () => {
  const toggled: ConversationSection[] = []
  const header = SectionHeader({ id: 'groups', label: 'Groups', count: 2, collapsed: true, onToggle: (id) => toggled.push(id) }) as ReactElement<{ onClick?: () => void }>
  header.props.onClick?.()
  assert.deepEqual(toggled, ['groups'])
})

test('a collapsed block stays collapsed when the app reopens', (t) => {
  installStorage(t)
  assert.match(openApp(), /data-directs="false" data-groups="false"/, 'a new app opens with both blocks expanded')
  assert.match(openApp('groups'), /data-directs="false" data-groups="true"/, 'collapsing Groups takes effect right away')
  assert.match(openApp(), /data-directs="false" data-groups="true"/, 'and Groups is still collapsed after reopening')
  assert.match(openApp('groups'), /data-directs="false" data-groups="false"/, 'expanding it again takes effect right away')
  assert.match(openApp(), /data-directs="false" data-groups="false"/, 'and it stays expanded after reopening')
})

test('a collapsed block hides its chats while the other block is untouched', (t) => {
  installStorage(t)
  saveCollapsedSections({ directs: false, groups: true })
  const [groups, directs] = blocks(render())
  assert.match(groups, /aria-expanded="false"/)
  assert.deepEqual(rowsOf(groups), [], 'a collapsed block hides its chats')
  assert.equal(countOf(groups), 2, 'but still tells how many it holds')
  assert.match(directs, /aria-expanded="true"/)
  assert.deepEqual(rowsOf(directs), ['Bo | Designer', 'Cia | PM', 'Ana | Engineer', 'Solo project'])
})

test('an unreadable stored preference leaves both blocks expanded', (t) => {
  const stored = installStorage(t)
  for (const bad of ['', 'not json', 'null', '[]', '7']) {
    stored.setItem('ogb.sidebarSections', bad)
    assert.deepEqual(loadCollapsedSections(), { directs: false, groups: false }, `stored value: ${JSON.stringify(bad)}`)
  }
})

test('blocks still collapse for the session when storage is unavailable', (t) => {
  installStorage(t).break()
  assert.match(openApp('groups'), /data-groups="true"/, 'the toggle works without storage')
  assert.match(openApp(), /data-groups="false"/, 'and nothing carries over to the next app open')
})
