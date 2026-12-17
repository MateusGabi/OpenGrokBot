import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Account } from './account.js'
import { Approvals } from './approvals.js'
import { FREQUENCY_SCHEDULES } from './cron.js'
import type { Memory } from './memory.js'
import { Orchestrator } from './orchestrator.js'
import { Routines } from './routines.js'
import { Store } from './store.js'
import type { Agent, Team } from '../shared/types.js'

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

interface Harness {
  store: Store
  orchestrator: Orchestrator
  routines: Routines
  notes: (string | undefined)[]
  calls: () => number
  cleanup: () => void
}

function harness(): Harness {
  const dir = mkdtempSync(path.join(tmpdir(), 'ogb-suggestion-'))
  const store = new Store(dir)
  store.seed(team)
  const memory = { read: () => '', update: async () => {} } as unknown as Memory
  const notes: (string | undefined)[] = []
  let calls = 0
  let routines!: Routines
  const orchestrator = new Orchestrator(() => team, store, new Account(path.join(dir, 'account.json')), new Approvals(), memory, () => false, {
    runTurn: async (params) => {
      calls++
      notes.push(params.note)
      params.handlers.onDelta('resposta')
      return { text: 'resposta' }
    },
    suggestRoutine: (input) => routines.suggest(input),
  })
  routines = new Routines(dir, (routine) => orchestrator.runRoutine(routine))
  return { store, orchestrator, routines, notes, calls: () => calls, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

async function until(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition')
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
}

async function idle(orchestrator: Orchestrator): Promise<void> {
  await until(() => !orchestrator.isBusy('dm-ana'))
}

test('a recurring owner message creates a pending_review routine and answers normally', async (t) => {
  const h = harness()
  t.after(h.cleanup)

  h.orchestrator.post('dm-ana', 'me lembre toda segunda-feira do status do projeto')
  await idle(h.orchestrator)

  assert.equal(h.calls(), 1, 'detection adds no provider call')
  const routines = h.routines.list()
  assert.equal(routines.length, 1)
  const routine = routines[0]
  assert.ok(routine)
  assert.equal(routine.status, 'pending_review')
  assert.equal(routine.enabled, false)
  assert.equal(routine.conversationId, 'dm-ana')
  assert.equal(routine.agentId, 'ana')
  assert.equal(routine.cron, FREQUENCY_SCHEDULES.weekly.cron)
  assert.equal(routine.nextRunAt, undefined, 'a pending routine has no scheduled run')
  assert.match(h.notes[0] ?? '', /waiting for the owner's approval/i)

  const reply = h.store.get('dm-ana')?.messages.find((m) => m.authorId === 'ana' && m.status === 'done')
  assert.equal(reply?.text, 'resposta', 'the normal reply still happens')
})

test('a normal message creates nothing and keeps one model call', async (t) => {
  const h = harness()
  t.after(h.cleanup)

  h.orchestrator.post('dm-ana', 'qual o status do projeto?')
  await idle(h.orchestrator)

  assert.equal(h.calls(), 1)
  assert.equal(h.routines.list().length, 0)
  assert.equal(h.notes[0], undefined)
})

test('a later turn neither duplicates the pending routine nor reminds the owner', async (t) => {
  const h = harness()
  t.after(h.cleanup)

  h.orchestrator.post('dm-ana', 'me lembre toda segunda-feira do status do projeto')
  await idle(h.orchestrator)
  assert.equal(h.routines.list().length, 1)
  assert.match(h.notes[0] ?? '', /Detector:/)

  // The owner ignores it and says something unrelated: no routine work, no reminder.
  h.orchestrator.post('dm-ana', 'obrigado')
  await idle(h.orchestrator)
  assert.equal(h.routines.list().length, 1)
  assert.equal(h.notes[1], undefined)
  assert.equal(h.calls(), 2)

  // Repeating the same request does not create a second pending routine either.
  h.orchestrator.post('dm-ana', 'me lembre toda segunda-feira do status do projeto')
  await idle(h.orchestrator)
  assert.equal(h.routines.list().length, 1)
  assert.equal(h.notes[2], undefined)
  assert.equal(h.calls(), 3)
})
