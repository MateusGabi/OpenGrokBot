/// <reference types="node" />
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Message, Team } from '../../../shared/types'
import { CopyMessageButton } from './CopyMessageButton'
import { MessageGroup } from './ChatView'

const team = {
  company: 'Acme',
  owner: { id: 'user', name: 'Owner', title: 'Founder' },
  agents: [
    { id: 'ana', name: 'Ana', role: 'Engineer', color: '#2f7ef5', shape: 'blob', muted: false },
    { id: 'qa', name: 'QA', role: 'QA', color: '#41a36d', shape: 'round', muted: false },
  ],
} as unknown as Team

/** One message from Ana, a finished employee's answer unless overridden. */
function message(overrides: Partial<Message> = {}): Message {
  return { id: 'm1', conversationId: 'dm-ana', authorId: 'ana', text: 'Done.', createdAt: 1, status: 'done', ...overrides }
}

function groupOf(...messages: Message[]): { authorId: string; messages: Message[] } {
  const first = messages[0]
  assert.ok(first, 'a group needs a message')
  return { authorId: first.authorId, messages }
}

function render(group: { authorId: string; messages: Message[] }): string {
  return renderToStaticMarkup(createElement(MessageGroup, { team, group, onReply: () => {} }))
}

/** The action bar under the last bubble: from its opening tag up to its close. */
function actionBar(html: string): string {
  const start = html.indexOf('class="message-meta"')
  assert.ok(start >= 0, 'expected an action bar under the message')
  return html.slice(start, html.indexOf('</div>', start))
}

/** Which of the message actions a rendered action bar offers. */
function actionsOf(group: { authorId: string; messages: Message[] }): { reply: boolean; copy: boolean } {
  const bar = actionBar(render(group))
  return { reply: bar.includes('>Reply</button>'), copy: bar.includes('aria-label="Copiar mensagem"') }
}

/** The declarations of the rule that styles `selector`, with comments dropped. */
function styleOf(file: 'settings.css' | 'features.css', selector: string): string {
  const css = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const exact = new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\s,{])`)
  const at = css.search(exact)
  assert.ok(at >= 0, `expected a rule for ${selector} in ${file}`)
  const open = css.indexOf('{', at)
  const close = css.indexOf('}', open)
  assert.ok(open > at && close > open, `expected a body for ${selector} in ${file}`)
  return css.slice(open + 1, close)
}

type Element = ReactElement<{ children?: ReactNode; [key: string]: unknown }>

/** Elements below `node` that pass `pick`, looking inside tags and fragments only and leaving components unrendered. */
function within(node: ReactNode, pick: (el: Element) => boolean): Element[] {
  if (node === null || node === undefined || typeof node === 'boolean') return []
  if (Array.isArray(node)) return node.flatMap((n) => within(n, pick))
  if (typeof node !== 'object' || !('props' in node)) return []
  const el = node as Element
  const own = pick(el) ? [el] : []
  return typeof el.type === 'function' ? own : [...own, ...within(el.props.children, pick)]
}

test("an employee's finished message offers Reply and, right after it, a copy button without text", () => {
  const bar = actionBar(render(groupOf(message())))
  const reply = bar.indexOf('>Reply</button>')
  const copy = bar.indexOf('aria-label="Copiar mensagem"')
  assert.ok(reply >= 0, 'Reply is still offered')
  assert.ok(copy > reply, 'copy comes after Reply in the same action bar, so Tab reaches Reply first and copy second')
  const open = bar.indexOf('<button', reply + 1)
  const inner = bar.slice(bar.indexOf('>', open) + 1, bar.indexOf('</button>', open))
  assert.match(inner, /^<svg[^>]*aria-hidden="true"[\s\S]*<\/svg>$/, 'the copy button holds an icon and no text')
})

test('the copy button appears exactly where Reply does, except on the messages the user wrote', () => {
  assert.deepEqual(actionsOf(groupOf(message())), { reply: true, copy: true })
  assert.deepEqual(actionsOf(groupOf(message({ authorId: 'user' }))), { reply: true, copy: false }, 'the user already has their own text')
  assert.deepEqual(actionsOf(groupOf(message({ status: 'streaming' }))), { reply: false, copy: false }, 'nothing to copy while the answer is still being written')
  assert.deepEqual(actionsOf(groupOf(message({ text: '' }))), { reply: false, copy: false })
})

test('a queued message says which provider it waits for and why', () => {
  const html = render(
    groupOf(
      message({
        text: '',
        status: 'streaming',
        queue: {
          providerId: 'claude',
          providerLabel: 'Claude',
          position: 3,
          ahead: 2,
          active: 3,
          limit: 3,
          waitingSince: 1,
          reason: 'Claude is running 3/3 calls; 2 ahead in the queue',
        },
      }),
    ),
  )
  assert.match(html, /waiting for Claude…/)
  assert.match(html, /Claude is running 3\/3 calls; 2 ahead in the queue/)
})

test('the copy button is handed the message as it was written, not as it is shown', () => {
  const text = '```ts\nconst answer = 42\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |'
  const uses = within(MessageGroup({ team, group: groupOf(message({ text })), onReply: () => {} }), (el) => el.type === CopyMessageButton)
  assert.equal(uses.length, 1)
  assert.equal(uses[0]?.props.text, text)
})

test('the actions appear on hover and, for the keyboard, while the message has focus', () => {
  for (const selector of ['.message-row:hover .message-meta', '.message-row:focus-within .message-meta']) {
    assert.match(styleOf('settings.css', selector), /opacity:\s*1/, `${selector}: reaching a message's actions with Tab reveals them just like hovering does`)
  }
})

test('the copy button is a 44x44 target that takes no height from the bar, so Reply does not move', () => {
  const rule = styleOf('features.css', '.message-action')
  const size = (property: 'width' | 'height') => Number(new RegExp(`${property}:\\s*(\\d+)px`).exec(rule)?.[1] ?? '')
  const [width, height] = [size('width'), size('height')]
  assert.ok(width >= 44, `the target is at least 44px wide (got ${width}px)`)
  assert.ok(height >= 44, `the target is at least 44px tall (got ${height}px)`)
  const margin = /margin:\s*(-?[\d.]+)px\s+(-?[\d.]+)px/.exec(rule)
  const block = Number(margin?.[1] ?? '')
  assert.ok(Number.isFinite(block) && block < 0, 'negative vertical margins keep the 44px target from sizing its row')
  const heightInBar = height + 2 * block
  assert.ok(heightInBar <= 12, `the target leaves a ${heightInBar}px box in the bar, no taller than the 12px line it sits on`)
})

test('a restricted reply says on the meta line who can read it', () => {
  const html = render(
    groupOf(
      message({
        authorId: 'user',
        replyTo: { messageId: 'm0', authorId: 'ana', excerpt: 'the question' },
        visibleTo: ['user', 'ana'],
      }),
    ),
  )
  assert.match(html, /Respondendo a Ana · visível para ela e você/)
})

test('a restricted reply that mentions someone lists every reader on the meta line', () => {
  const html = render(
    groupOf(
      message({
        authorId: 'user',
        replyTo: { messageId: 'm0', authorId: 'ana', excerpt: 'the question' },
        visibleTo: ['user', 'ana', 'qa'],
      }),
    ),
  )
  assert.match(html, /Respondendo a Ana · visível para ela, QA e você/)
})

test('a DM reply has no restricted-reader line', () => {
  const html = render(groupOf(message({ replyTo: { messageId: 'm0', authorId: 'ana', excerpt: 'earlier' } })))
  assert.doesNotMatch(html, /visível para/)
})

test('Reply still hands the composer the message it quotes', () => {
  const quoted: unknown[] = []
  const tree = MessageGroup({ team, group: groupOf(message({ id: 'm9', text: 'First line.\n\nSecond   line with   gaps.' })), onReply: (target) => quoted.push(target) })
  const reply = within(tree, (el) => el.props.className === 'link')[0] as ReactElement<{ onClick?: () => void }> | undefined
  assert.ok(reply, 'expected the Reply button')
  reply.props.onClick?.()
  assert.deepEqual(quoted, [{ messageId: 'm9', authorId: 'ana', excerpt: 'First line. Second line with gaps.' }])
})
