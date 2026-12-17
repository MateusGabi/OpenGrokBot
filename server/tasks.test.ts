import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Account } from './account.js'
import { Approvals } from './approvals.js'
import { subscribe } from './events.js'
import type { Memory } from './memory.js'
import { Orchestrator, firstLine, taskError } from './orchestrator.js'
import type { RunTurnParams, TurnResult } from './providers/types.js'
import { Store } from './store.js'
import type { Agent, ProviderQueueState, ServerEvent, Team } from '../shared/types.js'

const ana: Agent = {
  id: 'ana',
  name: 'Ana',
  role: 'Engineer',
  color: '#fff',
  shape: 'blob',
  provider: 'claude',
  model: 'claude-opus-5',
  effort: 'low',
  personality: 'p',
  tools: [],
  permissionMode: 'dontAsk',
  mcpServers: [],
  inheritClaudeSettings: false,
  autoApproveTools: false,
  muted: false,
  approvals: 'auto',
}

const team: Team = {
  company: 'Co',
  owner: { id: 'user', name: 'Owner', title: 'CEO' },
  workspace: '.',
  agents: [ana],
  providers: { claude: { kind: 'claude', label: 'Claude' } },
  mcpServers: {},
  skills: {},
  settings: { maxMessagesPerRound: 8, maxTurnsPerAgentPerRound: 2, maxTurnsPerReply: 40, groupMode: 'everyone', language: 'auto', notifications: false, autoReview: [] },
}

function harness(options: { run: (params: RunTurnParams) => Promise<TurnResult>; lingerMs?: number; transient?: (error: string) => boolean }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'ogb-tasks-'))
  const store = new Store(dir)
  store.seed(team)
  const memory = { read: () => '', update: async () => {} } as unknown as Memory
  const orchestrator = new Orchestrator(() => team, store, new Account(path.join(dir, 'account.json')), new Approvals(), memory, () => false, {
    runTurn: options.run,
    taskLingerMs: options.lingerMs ?? 30_000,
    restPausesMs: [10],
    isTransientError: options.transient ?? (() => false),
  })
  return { store, orchestrator, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

async function until(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition')
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
}

async function idle(orchestrator: Orchestrator): Promise<void> {
  await until(() => !orchestrator.isBusy('group'))
}

function queueState(position: number, ahead: number): ProviderQueueState {
  return { providerId: 'claude', providerLabel: 'Claude', position, ahead, active: 3, limit: 3, waitingSince: Date.now(), reason: `Claude is running 3/3 calls; ${ahead} ahead in the queue` }
}

/** Every event the server publishes while a test runs. */
function captureEvents(t: { after: (fn: () => void) => void }): ServerEvent[] {
  const events: ServerEvent[] = []
  const off = subscribe((event) => events.push(event))
  t.after(off)
  return events
}

test('a task title and an error stay one short line', () => {
  assert.equal(firstLine('  Fix   the build\nand more', 80), 'Fix the build')
  assert.equal(firstLine('x'.repeat(100), 10), 'xxxxxxxxx…')
  assert.equal(firstLine('', 80), '')
  assert.equal(
    taskError('Claude CLI exited with code 1\n    at Object.<anonymous> (file:///x.ts:3:4)\nnode:internal/process/task:1'),
    'Claude CLI exited with code 1',
    'stack frames never reach the panel',
  )
  assert.match(taskError('y'.repeat(200)), /…$/)
})

test('a turn appears in the panel, waits for its slot and ends as done', async (t) => {
  const events = captureEvents(t)
  let params: RunTurnParams | undefined
  let answer: (result: TurnResult) => void = () => {}
  const h = harness({
    lingerMs: 50,
    run: (p) => {
      params = p
      return new Promise<TurnResult>((resolve) => {
        answer = resolve
      })
    },
  })
  t.after(h.cleanup)

  h.orchestrator.post('group', 'Fix the build')
  await until(() => h.orchestrator.taskStates().length === 1)
  const live = h.orchestrator.taskStates()[0]
  assert.equal(live?.status, 'queued', 'the panel shows the turn before a provider slot opens')
  assert.equal(live?.conversationId, 'group')
  assert.equal(live?.agentId, 'ana')
  assert.equal(live?.title, 'Fix the build', 'the title comes from the request that started the turn')
  assert.ok(events.some((e) => e.type === 'task:update' && e.task.id === live?.id), 'the new turn is pushed over SSE')

  params?.handlers.onQueue?.(queueState(2, 1))
  await until(() => h.orchestrator.taskStates()[0]?.queue?.position === 2)
  assert.equal(h.orchestrator.taskStates()[0]?.status, 'queued')

  params?.handlers.onQueue?.(null)
  await until(() => h.orchestrator.taskStates()[0]?.status === 'running')
  params?.handlers.onActivity?.('Read server/index.ts')
  await until(() => h.orchestrator.taskStates()[0]?.detail === 'Read server/index.ts')
  assert.equal(h.orchestrator.taskStates()[0]?.queue, undefined, 'the slot wait is gone once the call runs')

  answer({ text: 'Fixed it.\nThe rest of the answer stays in the conversation.' })
  await idle(h.orchestrator)
  const done = h.orchestrator.taskStates()[0]
  assert.equal(done?.status, 'done')
  assert.equal(done?.detail, 'Fixed it.', 'only the first line is carried')
  assert.ok(done?.finishedAt)
  assert.ok(done?.messageId, 'the item knows which answer to open')

  await until(() => h.orchestrator.taskStates().length === 0)
  assert.ok(
    events.some((e) => e.type === 'tasks:remove' && e.ids.includes(live?.id ?? '')),
    'the panel empties itself once every turn is over',
  )
})

test('a failed turn reaches the panel as a short error, never a stack trace', async (t) => {
  captureEvents(t)
  const h = harness({
    run: async () => ({
      text: '',
      error: 'Claude CLI exited with code 1\n    at Object.<anonymous> (file:///x.ts:3:4)\nnode:internal/process/task:1',
    }),
  })
  t.after(h.cleanup)

  h.orchestrator.post('group', 'Fix the build')
  await idle(h.orchestrator)
  const failed = h.orchestrator.taskStates()[0]
  assert.equal(failed?.status, 'error')
  assert.equal(failed?.detail, 'Claude CLI exited with code 1')
  assert.doesNotMatch(failed?.detail ?? '', /at Object|node:internal/)
  assert.ok(failed?.finishedAt)
})

test('a task update is published for every state change', async (t) => {
  const events = captureEvents(t)
  const h = harness({
    run: async (params) => {
      params.handlers.onActivity?.('Run npm test')
      return { text: 'Done.' }
    },
  })
  t.after(h.cleanup)

  h.orchestrator.post('group', 'Fix the build')
  await idle(h.orchestrator)
  const updates = events.filter((e): e is Extract<ServerEvent, { type: 'task:update' }> => e.type === 'task:update')
  assert.deepEqual(
    updates.map((e) => e.task.status),
    ['queued', 'running', 'done'],
    'waiting, processing and done each reach the client without polling',
  )
})
