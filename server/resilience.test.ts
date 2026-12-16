import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Account } from './account.js'
import { Approvals } from './approvals.js'
import type { Memory } from './memory.js'
import { Orchestrator, REST_PAUSES_MS } from './orchestrator.js'
import { Routines } from './routines.js'
import { Store } from './store.js'
import type { RunTurnParams, TurnResult } from './providers/types.js'
import type { Agent, Message, Team } from '../shared/types.js'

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

const TIMEOUT = 'Download multimodal file timed out'

interface HarnessOptions {
  run: (params: RunTurnParams) => Promise<TurnResult>
  pauses?: readonly number[]
  transient?: (error: string) => boolean
}

function harness(options: HarnessOptions): { dir: string; store: Store; orchestrator: Orchestrator; cleanup: () => void } {
  const dir = mkdtempSync(path.join(tmpdir(), 'ogb-resilience-'))
  const store = new Store(dir)
  store.seed(team)
  const memory = { read: () => '', update: async () => {} } as unknown as Memory
  const orchestrator = new Orchestrator(() => team, store, new Account(path.join(dir, 'account.json')), new Approvals(), memory, () => false, {
    runTurn: options.run,
    restPausesMs: options.pauses ?? [10, 10, 10],
    isTransientError: options.transient ?? (() => true),
  })
  return { dir, store, orchestrator, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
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

function agentMessages(store: Store): Message[] {
  return store.get('group')?.messages.filter((m) => m.authorId === ana.id) ?? []
}

test('rest pauses are 30 s, 2 min and 5 min, three cycles max', () => {
  assert.deepEqual([...REST_PAUSES_MS], [30_000, 120_000, 300_000])
})

test('a transient failure publishes one rest message and waits the first pause', async (t) => {
  let calls = 0
  const h = harness({
    pauses: [5000, 5000, 5000],
    run: async (params) => {
      calls++
      params.handlers.onSession('session-1')
      return { text: '', error: TIMEOUT }
    },
  })
  t.after(h.cleanup)

  h.orchestrator.post('group', 'do a thing')
  await until(() => h.orchestrator.restingStates().length === 1)

  const rest = h.orchestrator.restingStates()[0]
  assert.equal(rest?.cycle, 1)
  assert.equal(rest?.maxCycles, 3)
  assert.ok(rest && rest.until - Date.now() > 4000, 'visible return time is the end of the 5 s test pause')
  assert.equal(calls, 1, 'does not retry before the pause ends')

  const rests = agentMessages(h.store).filter((m) => m.resting)
  assert.equal(rests.length, 1)
  assert.equal(rests[0]?.status, 'done')
  assert.match(rests[0]?.text ?? '', /descansando/i)

  h.orchestrator.stop('group')
  await idle(h.orchestrator)
})

test('wakes up, retries the same session and posts the real answer', async (t) => {
  const seen: (string | undefined)[] = []
  let calls = 0
  const h = harness({
    run: async (params) => {
      calls++
      seen.push(params.sessionId)
      params.handlers.onSession('session-1')
      if (calls === 1) return { text: '', error: TIMEOUT }
      params.handlers.onDelta('done!')
      return { text: 'done!', sessionId: 'session-1' }
    },
  })
  t.after(h.cleanup)

  h.orchestrator.post('group', 'work')
  await idle(h.orchestrator)

  assert.deepEqual(seen, [undefined, 'session-1'], 'retry resumes the session created by the failed call')
  const messages = agentMessages(h.store)
  assert.equal(messages.filter((m) => m.resting).length, 1)
  assert.equal(messages.at(-1)?.text, 'done!')
  assert.equal(messages.at(-1)?.status, 'done')
  assert.equal(h.orchestrator.restingStates().length, 0)
})

test('after three cycles the turn dies with today’s error and the rest state disappears', async (t) => {
  let calls = 0
  const h = harness({
    run: async () => {
      calls++
      return { text: '', error: TIMEOUT }
    },
  })
  t.after(h.cleanup)

  h.orchestrator.post('group', 'work')
  await idle(h.orchestrator)

  assert.equal(calls, 4, 'initial attempt plus three retries')
  const messages = agentMessages(h.store)
  assert.equal(messages.filter((m) => m.resting).length, 3, 'one rest message per cycle, never one per attempt')
  assert.equal(messages.at(-1)?.status, 'error')
  assert.match(messages.at(-1)?.text ?? '', /timed out/)
  assert.equal(h.orchestrator.restingStates().length, 0)
})

test('stop cancels the scheduled retry and clears the rest state', async (t) => {
  let calls = 0
  const h = harness({
    pauses: [5000, 5000, 5000],
    run: async () => {
      calls++
      return { text: '', error: TIMEOUT }
    },
  })
  t.after(h.cleanup)

  h.orchestrator.post('group', 'work')
  await until(() => h.orchestrator.restingStates().length === 1)
  h.orchestrator.stop('group')
  await idle(h.orchestrator)

  assert.equal(calls, 1)
  assert.equal(h.orchestrator.restingStates().length, 0)
})

test('a new owner message cancels the retry immediately and is served first', async (t) => {
  const lastOwnerText: string[] = []
  let calls = 0
  const h = harness({
    pauses: [5000, 5000, 5000],
    run: async (params) => {
      calls++
      lastOwnerText.push([...params.conversation.messages].reverse().find((m) => m.authorId === 'user')?.text ?? '')
      if (calls === 1) return { text: '', error: TIMEOUT }
      params.handlers.onDelta('second answer')
      return { text: 'second answer' }
    },
  })
  t.after(h.cleanup)

  h.orchestrator.post('group', 'first task')
  await until(() => h.orchestrator.restingStates().length === 1)

  h.orchestrator.post('group', 'second task')
  assert.equal(h.orchestrator.restingStates().length, 0, 'the rest state is gone as soon as the owner posts')

  await idle(h.orchestrator)
  assert.equal(calls, 2)
  assert.equal(lastOwnerText[1], 'second task')
  assert.equal(agentMessages(h.store).at(-1)?.text, 'second answer')
})

test('a turn that already ran a tool is not replayed', async (t) => {
  let calls = 0
  const h = harness({
    run: async (params) => {
      calls++
      params.handlers.onActivity('Write src/app.ts')
      return { text: '', error: TIMEOUT }
    },
  })
  t.after(h.cleanup)

  h.orchestrator.post('group', 'write a file')
  await idle(h.orchestrator)

  assert.equal(calls, 1)
  assert.equal(h.orchestrator.restingStates().length, 0)
  const last = agentMessages(h.store).at(-1)
  assert.equal(last?.status, 'error')
  assert.equal(last?.activity?.length, 1)
})

test('authentication and malformed-request errors keep today’s behavior', async (t) => {
  let calls = 0
  const errors = ['401 Unauthorized', '400 malformed request']
  const h = harness({
    transient: (error) => error.includes(TIMEOUT),
    run: async () => {
      const error = errors[calls] ?? TIMEOUT
      calls++
      return { text: '', error }
    },
  })
  t.after(h.cleanup)

  h.orchestrator.post('group', 'work')
  await idle(h.orchestrator)
  assert.equal(calls, 1)
  assert.equal(h.orchestrator.restingStates().length, 0)
  assert.equal(agentMessages(h.store).at(-1)?.status, 'error')

  // A permanent error also stays out of the rest loop.
  h.orchestrator.post('group', 'again')
  await idle(h.orchestrator)
  assert.equal(calls, 2)
  assert.equal(h.orchestrator.restingStates().length, 0)
})

test('a routine retries inside the same run and only errors after the last cycle', async (t) => {
  let calls = 0
  const h = harness({
    run: async () => {
      calls++
      return { text: '', error: TIMEOUT }
    },
  })
  t.after(h.cleanup)
  const routines = new Routines(h.dir, (routine) => h.orchestrator.runRoutine(routine))
  routines.upsert({ id: 'r1', name: 'Nightly', agentId: ana.id, conversationId: 'group', cron: '', instruction: 'do the job', enabled: true })

  let settled = false
  const pending = routines.trigger('r1').then((run) => {
    settled = true
    return run
  })
  await until(() => h.orchestrator.restingStates().length === 1)
  assert.equal(settled, false, 'the routine waits instead of recording an early error')

  const run = await pending
  assert.equal(run?.status, 'error')
  assert.equal(calls, 4)
  assert.equal(agentMessages(h.store).filter((m) => m.resting).length, 3)
  assert.equal(agentMessages(h.store).at(-1)?.status, 'error')
})

test('a routine that recovers returns ok and reports the real answer', async (t) => {
  let calls = 0
  const h = harness({
    run: async (params) => {
      calls++
      if (calls === 1) return { text: '', error: TIMEOUT }
      params.handlers.onDelta('routine done')
      return { text: 'routine done' }
    },
  })
  t.after(h.cleanup)
  const routines = new Routines(h.dir, (routine) => h.orchestrator.runRoutine(routine))
  routines.upsert({ id: 'r2', name: 'Nightly', agentId: ana.id, conversationId: 'group', cron: '', instruction: 'do the job', enabled: true })

  const run = await routines.trigger('r2')
  assert.equal(run?.status, 'ok')
  const messages = agentMessages(h.store)
  assert.equal(messages.filter((m) => m.resting).length, 1)
  assert.equal(messages.find((m) => m.id === run?.messageId)?.text, 'routine done')
  assert.equal(messages.at(-1)?.status, 'done')
})
