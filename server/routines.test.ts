import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FREQUENCY_SCHEDULES } from './cron.js'
import { Routines, type RoutineSuggestionInput } from './routines.js'

function tempDir(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'ogb-routines-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function suggestion(overrides: Partial<RoutineSuggestionInput> = {}): RoutineSuggestionInput {
  return {
    conversationId: 'dm-ana',
    agentId: 'ana',
    name: 'Status do projeto',
    instruction: 'me lembre toda segunda do status do projeto',
    cron: FREQUENCY_SCHEDULES.weekly.cron,
    frequency: FREQUENCY_SCHEDULES.weekly.label,
    sourceMessageId: 'm1',
    sourceSignature: 'me lembre do status do projeto',
    ...overrides,
  }
}

test('a suggestion is pending_review, disabled and never runs before approval', async (t) => {
  const dir = tempDir(t)
  let calls = 0
  const routines = new Routines(dir, async () => {
    calls++
    return { messageId: 'reply' }
  })

  const { routine, created } = routines.suggest(suggestion())
  assert.equal(created, true)
  assert.equal(routine.status, 'pending_review')
  assert.equal(routine.enabled, false)
  assert.equal(routine.nextRunAt, undefined)
  assert.equal(routine.source, 'detector')

  // Even if a stale file or a caller makes it look due, it still cannot run.
  routine.nextRunAt = Date.now() - 1000
  await routines.runDue()
  assert.equal(calls, 0)
  const manual = await routines.trigger(routine.id)
  assert.equal(manual?.status, 'skipped')
  assert.match(manual?.error ?? '', /pending review/)
  assert.equal(calls, 0)
})

test('approving activates the routine and it runs when due', async (t) => {
  const dir = tempDir(t)
  let calls = 0
  const routines = new Routines(dir, async () => {
    calls++
    return { messageId: 'reply' }
  })
  const { routine } = routines.suggest(suggestion())

  const approved = routines.approve(routine.id)
  assert.ok(approved)
  assert.equal(approved.status, 'active')
  assert.equal(approved.enabled, true)
  assert.ok(approved.nextRunAt && approved.nextRunAt > Date.now())

  approved.nextRunAt = Date.now() - 1
  await routines.runDue()
  assert.equal(calls, 1)
  assert.equal(approved.lastRunAt !== undefined, true)
  assert.equal(approved.runs[0]?.status, 'ok')
})

test('discarding removes the suggestion', (t) => {
  const dir = tempDir(t)
  const routines = new Routines(dir, async () => ({}))
  const { routine } = routines.suggest(suggestion())
  assert.equal(routines.delete(routine.id), true)
  assert.equal(routines.list().length, 0)
})

test('the detector never duplicates the same request in one conversation', (t) => {
  const dir = tempDir(t)
  const routines = new Routines(dir, async () => ({}))
  const first = routines.suggest(suggestion())
  const again = routines.suggest({ ...suggestion(), sourceMessageId: 'm2' })
  assert.equal(first.created, true)
  assert.equal(again.created, false)
  assert.equal(again.routine.id, first.routine.id)
  assert.equal(routines.list().length, 1)
})

test('legacy routines without a status still load as active', (t) => {
  const dir = tempDir(t)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    path.join(dir, 'routines.json'),
    JSON.stringify([
      {
        id: 'legacy',
        name: 'Legacy',
        agentId: 'ana',
        conversationId: 'dm-ana',
        cron: FREQUENCY_SCHEDULES.daily.cron,
        instruction: 'do it',
        enabled: true,
        createdAt: 1,
        runs: [],
      },
    ]),
  )

  const routines = new Routines(dir, async () => ({}))
  const legacy = routines.get('legacy')
  assert.equal(legacy?.status, 'active')
  assert.equal(legacy?.enabled, true)
  assert.ok(legacy?.nextRunAt)
})
