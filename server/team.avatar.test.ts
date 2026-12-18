import test from 'node:test'
import assert from 'node:assert/strict'
import { SHAPES } from '../shared/catalog.js'
import { parseAgent } from './team.js'

const raw = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'ana',
  name: 'Ana',
  role: 'Engineer',
  color: '#2f7ef5',
  personality: 'You are Ana.',
  ...over,
})

test('every avatar shape survives team parsing (MGM-285)', () => {
  for (const shape of SHAPES) assert.equal(parseAgent(raw({ shape })).shape, shape)
})

test('the eyes field survives parsing and validates its four moods (MGM-285)', () => {
  for (const eyes of ['pill', 'tilted', 'happy', 'shut']) {
    assert.equal(parseAgent(raw({ eyes })).eyes, eyes)
  }
  assert.throws(() => parseAgent(raw({ eyes: 'wink' })), /eyes/)
})

test('an old agent file without eyes stays on the pill fallback', () => {
  assert.equal(parseAgent(raw()).eyes, undefined)
})

test('an unknown shape is still rejected', () => {
  assert.throws(() => parseAgent(raw({ shape: 'star' })), /shape/)
})
