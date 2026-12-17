/// <reference types="node" />
import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Conversation, Message, Team } from '../../../shared/types'
import { markRead, markUnread } from '../unread'
import { Sidebar } from './Sidebar'

const team = {
  company: 'Acme',
  owner: { id: 'user', name: 'Owner', title: 'Founder' },
  agents: [{ id: 'ana', name: 'Ana', role: 'Engineer', color: '#2f7ef5', shape: 'blob', muted: false }],
} as unknown as Team

/** When Ana's old replies were sent: long before any app load in these tests. */
const OLD = 1_700_000_000_000

/** One reply from Ana in the direct chat. */
function reply(n: number, createdAt: number): Message {
  return { id: `m${n}`, conversationId: 'dm-ana', authorId: 'ana', text: `Reply ${n}`, createdAt, status: 'done' }
}

/** The direct chat with Ana: `history` replies sent long ago, then one reply for each time in `sentAt`. */
function chat(history: number, sentAt: number[] = []): Conversation {
  const times = [...Array.from({ length: history }, (_, i) => OLD + i), ...sentAt]
  return { id: 'dm-ana', kind: 'dm', name: '', memberIds: ['user', 'ana'], sessions: {}, messages: times.map((at, i) => reply(i + 1, at)) }
}

/** The browser's localStorage, which Node does not have. What a test saves stays saved for the rest of it. */
function installStorage(t: TestContext) {
  const data = new Map<string, string>()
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
    /** Makes every access fail, as when the browser denies storage. */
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

/**
 * The sidebar's props plus `working`, the employees executing in each chat. Main's Sidebar requires it since
 * MGM-233; declaring it here keeps this test typechecking on the branch and once it merges with main.
 */
type Props = ComponentProps<typeof Sidebar> & { working: Map<string, Set<string>> }

function render(conversations: Conversation[]): string {
  const props: Props = {
    team,
    conversations,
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
  }
  return renderToStaticMarkup(createElement(Sidebar, props))
}

/** The unread badge of each chat, in list order: its number, or nothing when the chat has none. */
function badges(html: string): string[] {
  return [...html.matchAll(/class="unread">([^<]*)</g)].map((m) => m[1] ?? '')
}

/* ---------- no read marker ---------- */

test('a chat without a read marker loads as read: its history gets no unread badge', (t) => {
  installStorage(t)
  assert.deepEqual(badges(render([chat(3)])), [], 'three old replies, none of them marked as unread')
})

test('a chat without a read marker counts only the replies that arrive after the app loaded', (t) => {
  installStorage(t)
  render([chat(3)])
  const aMinuteLater = Date.now() + 60_000
  assert.deepEqual(badges(render([chat(3, [aMinuteLater, aMinuteLater + 1])])), ['2'], 'the two new replies count, the three old ones do not')
})

test('the app opening is saved as the read marker of a chat that loads without one', (t) => {
  const storage = installStorage(t)
  render([chat(3)])
  const saved = JSON.parse(storage.getItem('ogb.lastRead') ?? '{}') as Record<string, unknown>
  assert.deepEqual(Object.keys(saved), ['dm-ana'], 'so the same baseline is there the next time the app opens')
  assert.equal(typeof saved['dm-ana'], 'number')
})

/* ---------- a read marker exists ---------- */

test('a chat with a read marker counts only the replies newer than the marker', (t) => {
  installStorage(t)
  // Ana replied at OLD, OLD + 1, OLD + 2 and OLD + 30; the marker sits at OLD + 1.
  markRead('dm-ana', OLD + 1)
  assert.deepEqual(badges(render([chat(3, [OLD + 30])])), ['2'], 'a reply sent exactly at the marker is already read')
})

/* ---------- marked as unread by hand ---------- */

test('a chat marked as unread by hand counts its whole history', (t) => {
  installStorage(t)
  render([chat(3)])
  markUnread('dm-ana')
  assert.deepEqual(badges(render([chat(3)])), ['3'], '"Mark as unread" in the sidebar menu')
})

/* ---------- storage unavailable ---------- */

test('a chat that cannot save its baseline keeps it for the session', async (t) => {
  installStorage(t).break()
  assert.deepEqual(badges(render([chat(3)])), [], 'the history still loads as read')
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.deepEqual(badges(render([chat(3, [Date.now()])])), ['1'], 'a reply that arrives after the load is still counted')
})
