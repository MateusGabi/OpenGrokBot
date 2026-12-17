/// <reference types="node" />
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Conversation, Message, Team, UsageSummary } from '../../../shared/types'
import { dateSeparatorBetween, formatDateSeparator } from '../format'
import { ChatView } from './ChatView'

const team = {
  company: 'Acme',
  owner: { id: 'user', name: 'Owner', title: 'Founder' },
  agents: [{ id: 'ana', name: 'Ana', role: 'Engineer', color: '#2f7ef5', shape: 'blob', muted: false }],
  providers: {},
} as unknown as Team

const usage = {
  byAgent: {},
  byConversation: {},
  byModel: {},
  total: { messages: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0 },
} as UsageSummary

/** One finished message from Ana unless overridden. */
function message(overrides: Partial<Message> = {}): Message {
  return { id: 'm1', conversationId: 'dm-ana', authorId: 'ana', text: 'Done.', createdAt: 1, status: 'done', ...overrides }
}

/** A local timestamp on the day `dayOffset` days from today. */
function at(dayOffset: number, hours: number, minutes: number): number {
  const d = new Date()
  d.setDate(d.getDate() + dayOffset)
  d.setHours(hours, minutes, 0, 0)
  return d.getTime()
}

/** The declarations of the rule that styles `selector`, with comments dropped. */
function styleOf(file: 'styles.css', selector: string): string {
  const css = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const exact = new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\s,{])`)
  const start = css.search(exact)
  assert.ok(start >= 0, `expected a rule for ${selector} in ${file}`)
  const open = css.indexOf('{', start)
  assert.ok(open > start, `expected a body for ${selector} in ${file}`)
  return css.slice(open + 1, css.indexOf('}', open))
}

test('today and yesterday read as words, other days as weekday plus date', () => {
  assert.equal(formatDateSeparator(at(0, 9, 5)), 'Hoje 09:05')
  assert.equal(formatDateSeparator(at(-1, 23, 45)), 'Ontem 23:45')
  assert.equal(formatDateSeparator(new Date(2024, 0, 16, 18, 0).getTime()), 'Ter 16/01 18:00')
})

test('every group with more than an hour of silence starts a new block, even on the same day', () => {
  const times = [at(0, 9, 0), at(0, 10, 30), at(0, 14, 0)]
  const labels = times.map((ts, i) => dateSeparatorBetween(times[i - 1], ts))
  assert.deepEqual(labels, ['Hoje 09:00', 'Hoje 10:30', 'Hoje 14:00'])
})

test('the day turn opens a block even when the messages are close together', () => {
  assert.equal(dateSeparatorBetween(at(-1, 23, 59), at(0, 0, 1)), 'Hoje 00:01')
})

test('messages within the same hour share a block and get no extra label', () => {
  assert.equal(dateSeparatorBetween(at(0, 9, 0), at(0, 9, 45)), null)
  assert.equal(dateSeparatorBetween(at(0, 9, 0), at(0, 10, 0)), null)
})

test('the first group always opens with its own label', () => {
  assert.equal(dateSeparatorBetween(undefined, at(0, 9, 0)), 'Hoje 09:00')
})

test('the chat paints one label per block, exactly where each group starts', () => {
  const conversation: Conversation = {
    id: 'dm-ana',
    kind: 'dm',
    name: '',
    memberIds: ['user', 'ana'],
    messages: [
      message({ id: 'm1', createdAt: at(-1, 23, 40) }),
      message({ id: 'm2', authorId: 'user', createdAt: at(0, 0, 10) }),
      message({ id: 'm3', createdAt: at(0, 0, 20) }),
      message({ id: 'm4', authorId: 'user', createdAt: at(0, 2, 0) }),
    ],
    sessions: {},
  }
  const previousWindow = globalThis.window
  // The header's window controls are Electron-only; server rendering only needs the lookup to exist.
  ;(globalThis as { window?: unknown }).window = { desktop: undefined }
  try {
    const html = renderToStaticMarkup(
      createElement(ChatView, {
        team,
        conversation,
        typing: new Set<string>(),
        usage,
        approvals: [],
        jumpTo: null,
        onEditAgent: () => {},
        onReply: () => {},
        profileOpen: true,
      }),
    )
    assert.equal(html.match(/class="date-separator"/g)?.length, 3)
    assert.match(html, />Ontem 23:40</)
    assert.match(html, />Hoje 00:10</)
    assert.match(html, />Hoje 02:00</)
    assert.doesNotMatch(html, />Hoje 00:20</, 'a group that continues the block gets no label of its own')
  } finally {
    ;(globalThis as { window?: unknown }).window = previousWindow
  }
})

test('the label is a quiet 12px --text-faint line with 16-20px of breathing room', () => {
  const rule = styleOf('styles.css', '.date-separator')
  assert.match(rule, /font-size:\s*12px/)
  assert.match(rule, /color:\s*var\(--text-faint\)/)
  assert.match(rule, /text-align:\s*center/)
  assert.doesNotMatch(rule, /border|background/, 'no horizontal rule, just text')
  assert.match(rule, /line-height:/, 'a fixed line-height keeps the label from resizing as it paints')
  const gap = Number(/gap:\s*(\d+)px/.exec(styleOf('styles.css', '.chat-messages'))?.[1] ?? '')
  const margin = Number(/margin:\s*(\d+)px\s+0/.exec(rule)?.[1] ?? '')
  const breathing = gap + margin
  assert.ok(breathing >= 16 && breathing <= 20, `the flex gap plus the label margin sums to ${breathing}px, within 16-20px`)
})
