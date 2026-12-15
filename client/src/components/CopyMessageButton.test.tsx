/// <reference types="node" />
import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { COPY_DENIED_NOTICE, CopyMessageButtonView, copyMessage, showConfirmationThen, useCopyMessage, type CopyFeedback } from './CopyMessageButton'

/** Messages whose formatting has to survive a copy exactly as the employee wrote them. */
const AS_WRITTEN = {
  'a code block': 'Run this:\n\n```sh\nnpm test\n```\n\nThen report.',
  'a table': '| Step | Result |\n|---|---|\n| 1 | ok |\n| 2 | skipped |',
  'a quote': '> Do not merge before review.\n\nNoted.',
  'inline formatting': 'Plain, **bold**, `code` and a [link](https://example.com).',
}

type Clipboard = Pick<globalThis.Clipboard, 'writeText'>

/** A clipboard that keeps what was written to it. `refuse` rejects the write, as a browser with the permission denied does. */
function clipboard(refuse = false): { api: Clipboard; written: string[] } {
  const written: string[] = []
  return {
    written,
    api: {
      writeText: async (text) => {
        if (refuse) throw new DOMException('Write permission denied.', 'NotAllowedError')
        written.push(text)
      },
    },
  }
}

/** The browser's `navigator.clipboard`, which Node does not have. */
function installClipboard(t: TestContext, api: Clipboard): void {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { ...(original?.value as object | undefined), clipboard: api } })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'navigator', original)
    else delete (globalThis as { navigator?: unknown }).navigator
  })
}

/** Lets the promises started before it settle. */
const settled = () => new Promise<void>((resolve) => setImmediate(resolve))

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

const IDLE: CopyFeedback = { kind: 'idle' }
const COPIED: CopyFeedback = { kind: 'copied', attempt: 1 }
const DENIED: CopyFeedback = { kind: 'denied', attempt: 1 }

const render = (feedback: CopyFeedback) => renderToStaticMarkup(createElement(CopyMessageButtonView, { feedback, onCopy: () => {} }))

/** The copy button's opening tag and what it holds. */
function buttonOf(html: string): { tag: string; inner: string } {
  const open = html.indexOf('<button')
  const openEnd = html.indexOf('>', open)
  const close = html.indexOf('</button>', openEnd)
  assert.ok(open >= 0 && openEnd > open && close > openEnd, 'expected the copy button')
  return { tag: html.slice(open, openEnd + 1), inner: html.slice(openEnd + 1, close) }
}

/** The status line that tells screen readers what the last copy attempt did. */
function statusOf(html: string): { attrs: string; text: string } {
  const match = /<span role="status"([^>]*)>([\s\S]*?)<\/span>/.exec(html)
  assert.ok(match, 'expected a status line for the last copy attempt')
  return { attrs: match[1] ?? '', text: match[2] ?? '' }
}

/* ---------- copying ---------- */

test('copying a message puts all of it on the clipboard, as the markdown it was written in', async () => {
  for (const [shape, text] of Object.entries(AS_WRITTEN)) {
    const { api, written } = clipboard()
    assert.equal(await copyMessage(text, api), 'copied', shape)
    assert.deepEqual(written, [text], `${shape}: one write, with the code fences, pipes and angle brackets intact`)
  }
})

test('a browser that refuses the clipboard is reported as denied instead of failing', async () => {
  const { api, written } = clipboard(true)
  assert.equal(await copyMessage(AS_WRITTEN['a code block'], api), 'denied')
  assert.deepEqual(written, [], 'nothing reached the clipboard')
})

test('a page that has no Clipboard API is reported as denied', async () => {
  assert.equal(await copyMessage(AS_WRITTEN['a code block'], undefined), 'denied')
})

test('pressing the copy button copies the whole message it belongs to', async (t) => {
  const { api, written } = clipboard()
  installClipboard(t, api)
  let press: () => void = () => assert.fail('the copy button did not render')
  // Server rendering runs the real hook once, which is enough to take hold of what a click runs.
  function Probe({ text }: { text: string }) {
    press = useCopyMessage(text).copy
    return null
  }
  const text = AS_WRITTEN['a table']
  assert.ok(text)
  renderToStaticMarkup(createElement(Probe, { text }))
  press()
  await settled()
  assert.deepEqual(written, [text])
})

/* ---------- feedback ---------- */

test('the confirmation gives way to the copy icon after about a second and a half', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const backToCopy = t.mock.fn()
  showConfirmationThen(backToCopy)
  t.mock.timers.tick(1000)
  assert.equal(backToCopy.mock.callCount(), 0, 'one second in, the copy is still confirmed')
  t.mock.timers.tick(1000)
  assert.equal(backToCopy.mock.callCount(), 1, 'two seconds in, the copy icon is back')
})

test('a later attempt ends the countdown left by the one before it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const backToCopy = t.mock.fn()
  showConfirmationThen(backToCopy)()
  t.mock.timers.tick(5000)
  assert.equal(backToCopy.mock.callCount(), 0, 'a countdown that was cancelled never changes what the button shows')
})

test('the copy button is an icon without a label, named for screen readers', () => {
  const { tag, inner } = buttonOf(render(IDLE))
  assert.match(tag, /<button type="button"/, 'a plain button: Tab focuses it and Enter and Space press it')
  assert.match(tag, /aria-label="Copiar mensagem"/)
  assert.doesNotMatch(tag, /disabled|tabindex="-1"/, 'nothing keeps it out of the tab order')
  assert.match(inner, /^<svg[^>]*aria-hidden="true"[\s\S]*<\/svg>$/, 'it holds an icon and no text')
})

test('a copy is confirmed on the button by swapping its icon for a check', () => {
  const idle = buttonOf(render(IDLE))
  const copied = buttonOf(render(COPIED))
  assert.notEqual(copied.inner, idle.inner, 'the icon changes')
  assert.equal(copied.tag.replace(' is-copied', ''), idle.tag, 'and nothing else does: the button keeps its name and stays without text')
})

test('screen readers are told that the message was copied', () => {
  const { attrs, text } = statusOf(render(COPIED))
  assert.equal(text, 'Message copied')
  assert.match(attrs, /sr-only/, 'the confirmation stays on the button: no text appears in the action bar')
  assert.equal(statusOf(render(IDLE)).text, '', 'and nothing is announced before the first copy')
})

test('a refused clipboard shows a notice next to the button instead of a confirmation', () => {
  const html = render(DENIED)
  assert.equal(buttonOf(html).inner, buttonOf(render(IDLE)).inner, 'a copy that did not happen is not confirmed')
  const { attrs, text } = statusOf(html)
  assert.equal(text, COPY_DENIED_NOTICE)
  assert.match(text, /select/i, 'the notice points to selecting the text by hand')
  assert.doesNotMatch(attrs, /sr-only/, 'the notice is shown to the user, not only to screen readers')
})

test('clicking the button runs the copy, which is also what Enter does on a focused button', () => {
  const presses: string[] = []
  // The view is pure (no hooks), so calling it returns the button element directly.
  const button = within(CopyMessageButtonView({ feedback: IDLE, onCopy: () => presses.push('pressed') }), (el) => el.type === 'button')[0] as ReactElement<{ onClick?: () => void }> | undefined
  assert.ok(button, 'expected the copy button')
  button.props.onClick?.()
  assert.deepEqual(presses, ['pressed'])
})

test('a refused copy leaves the message text selectable, as the notice tells the user to do', () => {
  const css = ['features.css', 'settings.css', 'styles.css']
    .map((file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'))
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
  // Each `selector { … }` block that opts out of selection, by the selector that owns it.
  const unselectable = css
    .split('}')
    .filter((block) => /user-select:\s*none/.test(block))
    .map((block) => block.slice(0, block.lastIndexOf('{')).trim())
  assert.ok(unselectable.length > 0, 'expected the copy button to opt out of selection')
  assert.deepEqual(unselectable, ['.message-action'], 'only the button itself is unselectable: the message stays there to be selected and copied by hand')
})
