/// <reference types="node" />
import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AppState, BackgroundTask, Conversation, Team, UsageSummary } from '../../../shared/types'
import { initialState, reducer } from '../state'
import { ChatView } from './ChatView'
import { TaskRow, TasksPanel } from './Tasks'

const team = {
  company: 'Acme',
  owner: { id: 'user', name: 'Owner', title: 'Founder' },
  agents: [
    { id: 'ana', name: 'Ana', role: 'Engineer', color: '#2f7ef5', shape: 'blob', provider: 'claude', model: 'claude-opus-5', effort: 'low', muted: false },
    { id: 'bo', name: 'Bo', role: 'Designer', color: '#f59e0b', shape: 'round', provider: 'claude', model: 'claude-opus-5', effort: 'low', muted: false },
  ],
  providers: { claude: { kind: 'claude', label: 'Claude' } },
} as unknown as Team

const emptyUsage: UsageSummary = {
  byAgent: {},
  byConversation: {},
  byModel: {},
  total: { messages: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0 },
}

function task(overrides: Partial<BackgroundTask> = {}): BackgroundTask {
  return {
    id: 't1',
    conversationId: 'dm-ana',
    agentId: 'ana',
    title: 'Fix the build',
    status: 'running',
    startedAt: 1_000,
    detail: 'Read server/index.ts',
    ...overrides,
  }
}

function render(tasks: BackgroundTask[], onOpen: (task: BackgroundTask) => void = () => {}): string {
  return renderToStaticMarkup(createElement(TasksPanel, { team, tasks, onOpen }))
}

const row = (overrides: Partial<BackgroundTask> = {}, onOpen: (task: BackgroundTask) => void = () => {}): ReactElement => {
  const t = task(overrides)
  return TaskRow({ team, task: t, now: t.finishedAt ?? t.startedAt + 5_000, onOpen }) as ReactElement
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

/* ---------- what the panel shows ---------- */

test('the panel lists the turns running right now with agent, status and elapsed time', () => {
  const startedAt = Date.now() - 5_000
  const html = render([
    task({ id: 't1', agentId: 'ana', title: 'Fix the build', status: 'running', startedAt }),
    task({
      id: 't2',
      agentId: 'bo',
      title: 'Draft the launch note',
      status: 'queued',
      startedAt,
      detail: '',
      queue: { providerId: 'claude', providerLabel: 'Claude', position: 3, ahead: 2, active: 3, limit: 3, waitingSince: startedAt, reason: 'Claude is running 3/3 calls; 2 ahead in the queue' },
    }),
  ])
  assert.match(html, /Tarefas em andamento/, 'the panel carries the name the issue gives it')
  assert.equal(html.split('class="task is-').length - 1, 2, 'each turn is one item')
  assert.match(html, /Fix the build/)
  assert.match(html, /Draft the launch note/)
  assert.match(html, />Ana</, 'the panel names the employee responsible')
  assert.match(html, />Bo</)
  assert.match(html, /Processando/)
  assert.match(html, /Aguardando/)
  assert.match(html, /Claude · 3\/3 chamadas · 2 na fila/, 'a waiting turn says why it waits')
  assert.match(html, /class="task-time">5\.\ds</, 'elapsed time counts the wait and the work')
})

test('active turns come before the ones that already ended', () => {
  const html = render([
    task({ id: 'done', title: 'Already answered', status: 'done', startedAt: 100, finishedAt: 900, detail: 'Done.' }),
    task({ id: 'active', title: 'Still going', status: 'running', startedAt: 200 }),
    task({ id: 'error', title: 'Broke down', status: 'error', startedAt: 150, finishedAt: 800, detail: 'Timed out.' }),
  ])
  assert.ok(html.indexOf('Still going') < html.indexOf('Already answered'), 'work in progress stays at the top')
  assert.ok(html.indexOf('Still going') < html.indexOf('Broke down'), 'errors join the finished group, below')
})

/* ---------- how a turn ends ---------- */

test('a finished turn reads as done, freezes its time and opens its conversation', () => {
  const opened: BackgroundTask[] = []
  const html = render([task({ status: 'done', startedAt: 1_000, finishedAt: 4_500, detail: 'The build is green.', messageId: 'm9' })])
  assert.match(html, /Concluída/)
  assert.match(html, /class="task-time">3\.5s</, 'the clock stops when the turn ends')
  assert.match(html, /The build is green\./, 'a one-line summary, not the conversation')

  const button = within(row({ status: 'done', messageId: 'm9' }, (t) => opened.push(t)), (el) => el.props.className === 'task-open')[0] as ReactElement<{ onClick?: () => void }> | undefined
  assert.ok(button, 'a finished turn offers a way into its conversation')
  button.props.onClick?.()
  assert.deepEqual(
    opened.map((t) => [t.conversationId, t.messageId]),
    [['dm-ana', 'm9']],
  )
})

test('a failed turn shows an error with a short message and no stack trace', () => {
  const html = render([task({ status: 'error', startedAt: 1_000, finishedAt: 2_000, detail: 'Claude CLI exited with code 1', messageId: undefined })])
  assert.match(html, /Erro/)
  assert.match(html, /Claude CLI exited with code 1/)
  assert.doesNotMatch(html, /node:internal|\bat .*:\d+:\d+|Error:.*\n\s+at /, 'the panel never carries a stack trace')
  assert.match(html, /class="task is-error"/)
})

test('with nothing running the panel renders nothing at all', () => {
  assert.equal(render([]), '', 'the panel leaves with the last turn')
})

/* ---------- the SSE stream moves it ---------- */

test('task events from the SSE stream update the panel without a reload', () => {
  const live = task({ status: 'queued', startedAt: 2_000, detail: '' })
  const appState: AppState = { team, conversations: [], busy: [], usage: emptyUsage, account: { windows: {} }, routines: [], approvals: [], resting: [], tasks: [live] }
  let state = reducer(initialState, { type: 'state', state: appState })
  assert.match(render(state.tasks), /Aguardando/)

  state = reducer(state, { type: 'event', event: { type: 'task:update', task: { ...live, status: 'running', detail: 'Read server/orchestrator.ts' } } })
  assert.match(render(state.tasks), /Processando/)
  assert.match(render(state.tasks), /Read server\/orchestrator\.ts/)

  state = reducer(state, { type: 'event', event: { type: 'task:update', task: { ...live, status: 'done', finishedAt: 6_000, detail: 'Every check passed.', messageId: 'm3' } } })
  assert.match(render(state.tasks), /Concluída/)
  assert.match(render(state.tasks), /Every check passed\./)

  state = reducer(state, { type: 'event', event: { type: 'tasks:remove', ids: [live.id] } })
  assert.equal(render(state.tasks), '', 'when every turn is over the panel disappears')
})

test('an update patches the item in place instead of adding a second one', () => {
  const live = task({ status: 'queued' })
  let state = reducer(initialState, { type: 'event', event: { type: 'task:update', task: live } })
  state = reducer(state, { type: 'event', event: { type: 'task:update', task: { ...live, status: 'running' } } })
  assert.equal(state.tasks.length, 1)
  assert.equal(state.tasks[0]?.status, 'running')
})

/* ---------- where it lives ---------- */

const conversation: Conversation = { id: 'dm-ana', kind: 'dm', name: '', memberIds: ['user', 'ana'], messages: [], sessions: {} }

/** The info panel reads `window.desktop`; there is none in Node, so stub one out for the render. */
function renderChatView(tasks: BackgroundTask[], onOpenTask: (task: BackgroundTask) => void = () => {}): string {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { desktop: undefined } })
  try {
    return renderToStaticMarkup(
      createElement(ChatView, {
        team,
        conversation,
        typing: new Set<string>(),
        usage: emptyUsage,
        approvals: [],
        tasks,
        jumpTo: null,
        onEditAgent: () => {},
        onReply: () => {},
        onOpenTask,
        profileOpen: false,
      }),
    )
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow)
    else delete (globalThis as { window?: unknown }).window
  }
}

test('the tasks sit below Members in the right-hand info panel', () => {
  const html = renderChatView([task()])
  assert.match(html, /<aside class="info-panel">/, 'expected the right-hand info panel')
  const panelStart = html.indexOf('<aside class="info-panel">')
  const panelEnd = html.indexOf('</aside>', panelStart)
  const members = html.indexOf('<h2>Members</h2>', panelStart)
  const tasks = html.indexOf('>Tarefas em andamento</h2>', panelStart)
  assert.ok(members >= 0, 'the panel keeps its member list')
  assert.ok(tasks > members, 'the tasks panel starts below the Members block')
  assert.ok(tasks < panelEnd, 'the tasks panel lives inside the right-hand panel, before it closes')
})

test('with nothing running the right-hand panel carries no tasks section', () => {
  const html = renderChatView([])
  assert.match(html, /<aside class="info-panel">/)
  assert.match(html, /<h2>Members<\/h2>/)
  assert.doesNotMatch(html, /Tarefas em andamento/)
})
