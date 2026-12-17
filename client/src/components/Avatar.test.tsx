/// <reference types="node" />
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Conversation, Team, UsageSummary } from '../../../shared/types'
import type { Person } from '../people'
import { Avatar, AvatarCluster } from './Avatar'
import { ChatView } from './ChatView'
import { Sidebar } from './Sidebar'

const ana: Person = { id: 'ana', label: 'Ana | Engineer', name: 'Ana', color: '#2f7ef5', kind: 'agent' }
const bo: Person = { id: 'bo', label: 'Bo | Designer', name: 'Bo', color: '#f59e0b', kind: 'agent' }
const cia: Person = { id: 'cia', label: 'Cia | PM', name: 'Cia', color: '#22c55e', kind: 'agent' }
const dave: Person = { id: 'dave', label: 'Dave | QA', name: 'Dave', color: '#a855f7', kind: 'agent' }

const team = {
  company: 'Acme',
  owner: { id: 'user', name: 'Owner', title: 'Founder' },
  agents: [
    { id: 'ana', name: 'Ana', role: 'Engineer', color: ana.color, shape: 'blob', provider: 'claude', model: 'opus', effort: 'high', muted: false },
    { id: 'bo', name: 'Bo', role: 'Designer', color: bo.color, shape: 'round', provider: 'claude', model: 'opus', effort: 'high', muted: false },
  ],
  providers: { claude: { kind: 'claude', label: 'Claude' } },
  mcpServers: {},
  skills: {},
  settings: {},
} as unknown as Team

const emptyUsage: UsageSummary = {
  byAgent: {},
  byConversation: {},
  byModel: {},
  total: { messages: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0 },
}

const dm = (status: 'streaming' | 'done' | 'error'): Conversation => ({
  id: 'dm-ana',
  kind: 'dm',
  name: '',
  memberIds: ['user', 'ana'],
  messages: [{ id: 'm1', conversationId: 'dm-ana', authorId: 'ana', text: status === 'streaming' ? 'Working…' : 'Done.', createdAt: 1700000000000, status }],
  sessions: {},
})

const count = (html: string, needle: string): number => html.split(needle).length - 1

/* ---------- one avatar ---------- */

test('a working avatar keeps the same box and shows a dot with three ripples in the bot color', () => {
  const html = renderToStaticMarkup(createElement(Avatar, { person: ana, size: 44, working: true }))
  assert.match(html, /class="avatar avatar-working"/)
  assert.match(html, /style="width:44px;height:44px;color:#2f7ef5"/)
  assert.match(html, /role="img"/)
  assert.match(html, /aria-label="Ana — trabalhando"/)
  assert.match(html, /class="work-dot"/)
  assert.equal(count(html, 'class="wave"'), 3, 'a lone avatar gets a full lake: three rings')
  assert.match(html, /animation-delay:0s/)
  assert.match(html, /animation-delay:0\.53s/)
  assert.match(html, /animation-delay:1\.06s/)
})

test('when work ends the resting face returns in the same box with no dot or ripples', () => {
  const working = renderToStaticMarkup(createElement(Avatar, { person: ana, size: 44, working: true }))
  const resting = renderToStaticMarkup(createElement(Avatar, { person: ana, size: 44, working: false }))
  assert.match(working, /width:44px;height:44px/)
  assert.match(resting, /<svg class="avatar" width="44" height="44"/)
  assert.match(resting, /aria-label="Ana"/)
  assert.doesNotMatch(resting, /avatar-working|work-dot|class="wave"/)
})

/* ---------- the group cluster ---------- */

test('each working member becomes one dot in its own slot; resting faces, +N and the box stay put', () => {
  const resting = renderToStaticMarkup(createElement(AvatarCluster, { people: [ana, bo, cia, dave], size: 40 }))
  const html = renderToStaticMarkup(
    createElement(AvatarCluster, { people: [ana, bo, cia, dave], size: 40, working: new Set(['ana', 'bo']) }),
  )
  assert.match(resting, /class="avatar-cluster" style="width:53px;height:40px"/)
  assert.match(html, /class="avatar-cluster" style="width:53px;height:40px"/, 'the cluster box does not change')
  assert.equal(count(html, 'class="avatar avatar-working is-cluster"'), 2, 'only the two working bots become dots')
  assert.equal(count(html, 'class="wave"'), 2, 'a cluster slot gets one wave, not three')
  assert.match(html, /animation-delay:0s/)
  assert.match(html, /animation-delay:0\.53s/, 'the second active bot is offset by 0.53s')
  assert.match(html, /<svg class="avatar" width="29" height="29"/, 'resting members keep their mini face')
  assert.match(html, /class="avatar-cluster-more">\+1</)
  assert.match(html, /role="img"/)
  assert.match(html, /aria-label="Ana, Bo, Cia — Ana e Bo trabalhando"/)
})

test('a cluster with nobody working keeps its old accessible markup', () => {
  const html = renderToStaticMarkup(createElement(AvatarCluster, { people: [ana, bo, cia], size: 40 }))
  assert.doesNotMatch(html, /avatar-working/)
  assert.doesNotMatch(html, /trabalhando/)
  assert.doesNotMatch(html, /role="img"/)
})

/* ---------- the three surfaces ---------- */

test('the sidebar conversation avatar shows the working state of its bot', () => {
  const html = renderToStaticMarkup(
    createElement(Sidebar, {
      team,
      conversations: [dm('streaming')],
      activeId: 'dm-ana',
      busy: new Set(['dm-ana']),
      working: new Map([['dm-ana', new Set(['ana'])]]),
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
    }),
  )
  assert.match(html, /class="conversation-avatar"><span class="avatar avatar-working"/)
  assert.match(html, /aria-label="Ana — trabalhando"/)
})

test('the chat header and the streaming message line both show the working state, then return to rest', (t) => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { desktop: undefined } })
  t.after(() => {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow)
    else delete (globalThis as { window?: unknown }).window
  })

  const props = {
    team,
    usage: emptyUsage,
    approvals: [],
    jumpTo: null,
    onEditAgent: () => {},
    onReply: () => {},
    profileOpen: true,
  }
  const working = renderToStaticMarkup(
    createElement(ChatView, { ...props, conversation: dm('streaming'), typing: new Set(['ana']) }),
  )
  const resting = renderToStaticMarkup(
    createElement(ChatView, { ...props, conversation: dm('done'), typing: new Set<string>() }),
  )

  assert.equal(count(working, 'class="avatar avatar-working"'), 2, 'header avatar and message avatar are working')
  assert.equal(count(working, 'aria-label="Ana — trabalhando"'), 2)
  assert.doesNotMatch(resting, /avatar-working/, 'finishing the turn returns both avatars in the same render')
  assert.match(resting, /<svg class="avatar" width="30" height="30" viewBox="0 0 40 40" aria-label="Ana"/, 'header keeps its 30px box')
  assert.match(resting, /<svg class="avatar" width="28" height="28" viewBox="0 0 40 40" aria-label="Ana"/, 'message keeps its 28px box')
})

/* ---------- accessibility and motion ---------- */

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n')

test('reduced motion hides the ripples and leaves the static dot as the cue', () => {
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
  assert.match(reduced, /\.avatar-working \.wave\s*\{[^}]*display:\s*none/)
  const working = renderToStaticMarkup(createElement(Avatar, { person: ana, size: 36, working: true }))
  assert.match(working, /class="work-dot"/, 'the dot is present regardless of the motion preference')
})

test('the ripple keyframes only move transform and opacity, never dimensions', () => {
  const block = (name: string): string => {
    const start = css.indexOf(`@keyframes ${name}`)
    const end = css.indexOf('\n\n', start)
    return css.slice(start, end === -1 ? undefined : end)
  }
  for (const frames of [block('ripple'), block('ripple-cluster')]) {
    assert.match(frames, /transform:/)
    assert.match(frames, /opacity:/)
    assert.doesNotMatch(frames, /\b(width|height|inset|top|left|margin|padding)\s*:/)
  }
})

test('hover keeps the avatar reactions without blurring the other conversations (MGM-237)', () => {
  assert.doesNotMatch(css, /\.conversation-list:has\(\.conversation:hover\) \.conversation:not\(:hover\)/)
  assert.match(css, /\.conversation:hover \.avatar-eyes/)
  assert.match(css, /\.conversation:hover \.avatar-mouth/)
})
