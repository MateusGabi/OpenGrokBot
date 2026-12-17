import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CRON_PRESETS, FREQUENCY_SCHEDULES } from './cron.js'
import { detectRoutineOpportunity, routineSignature, ROUTINE_WINDOW } from './routineDetector.js'
import type { Conversation, Message } from '../shared/types.js'

let seq = 0
function message(authorId: string, text: string): Message {
  return { id: `m${++seq}`, conversationId: 'c', authorId, text, createdAt: seq, status: 'done' }
}

function conversation(messages: Message[]): Conversation {
  return { id: 'c', kind: 'dm', name: 'DM', memberIds: ['user', 'ana'], messages, sessions: {} }
}

test('detects a Monday request and infers a weekly Monday schedule', () => {
  const trigger = message('user', 'me lembre toda segunda-feira do status do projeto')
  const found = detectRoutineOpportunity(conversation([trigger]), trigger)
  assert.ok(found)
  assert.equal(found.cron, FREQUENCY_SCHEDULES.weekly.cron)
  assert.equal(found.frequency, FREQUENCY_SCHEDULES.weekly.label)
  assert.equal(found.instruction, trigger.text)
  assert.match(found.name, /status do projeto/)
})

test('detects the other recurrence keywords and their frequency', () => {
  const cases: { text: string; frequency: 'daily' | 'weekly' | 'monthly' }[] = [
    { text: 'quero uma lista semanal', frequency: 'weekly' },
    { text: 'me manda o resumo toda semana', frequency: 'weekly' },
    { text: 'me manda o resumo todo dia', frequency: 'daily' },
    { text: 'atualiza isso diariamente', frequency: 'daily' },
    { text: 'faz a cobrança mês que vem', frequency: 'monthly' },
    { text: 'relatório mensal', frequency: 'monthly' },
    { text: 'dispara o aviso cada vez que o deploy falhar', frequency: 'daily' },
  ]
  for (const c of cases) {
    const trigger = message('user', c.text)
    const found = detectRoutineOpportunity(conversation([trigger]), trigger)
    assert.ok(found, c.text)
    assert.equal(found.cron, FREQUENCY_SCHEDULES[c.frequency].cron, c.text)
  }
})

test('an ambiguous "cada vez que" falls back to daily and says so', () => {
  const trigger = message('user', 'cada vez que o cliente reclamar, me avisa')
  const found = detectRoutineOpportunity(conversation([trigger]), trigger)
  assert.ok(found)
  assert.equal(found.cron, FREQUENCY_SCHEDULES.daily.cron)
  assert.match(found.frequency, /inferred/)
})

test('the schedules the detector uses are all UI presets', () => {
  const presets = new Set(CRON_PRESETS.map((p) => p.cron))
  for (const schedule of Object.values(FREQUENCY_SCHEDULES)) assert.ok(presets.has(schedule.cron), schedule.cron)
})

test('normal messages and non-owner messages do not create an opportunity', () => {
  const normal = message('user', 'qual a segunda opção?')
  assert.equal(detectRoutineOpportunity(conversation([normal]), normal), null)
  const fromAgent = message('ana', 'toda segunda eu faço isso')
  assert.equal(detectRoutineOpportunity(conversation([fromAgent]), fromAgent), null)
  const empty = message('user', '   ')
  assert.equal(detectRoutineOpportunity(conversation([empty]), empty), null)
})

test('only the owner messages inside the last 40-message window can trigger', () => {
  const old = message('user', 'me lembre toda segunda do status')
  const filler = Array.from({ length: ROUTINE_WINDOW }, (_, i) => message('user', `mensagem ${i}`))
  const latest = filler.at(-1)
  assert.ok(latest)
  // The old keyword is outside the window, even though it is in the conversation.
  assert.equal(detectRoutineOpportunity(conversation([old, ...filler]), old), null)
  // A normal latest message does not re-open the old request.
  assert.equal(detectRoutineOpportunity(conversation([old, ...filler]), latest), null)
  // A keyword in the latest message still works.
  const fresh = message('user', 'me manda o status toda segunda')
  assert.ok(detectRoutineOpportunity(conversation([old, ...filler, fresh]), fresh))
})

test('the signature ignores the recurrence words so near-identical requests dedupe', () => {
  assert.equal(routineSignature('me lembre toda segunda do status do projeto'), routineSignature('me lembre semanalmente do status do projeto'))
  assert.notEqual(routineSignature('me lembre toda segunda do status do projeto'), routineSignature('me lembre toda segunda da receita'))
})
