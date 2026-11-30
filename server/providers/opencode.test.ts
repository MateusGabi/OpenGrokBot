import test from 'node:test'
import assert from 'node:assert/strict'
import * as opencodeModule from './opencode.js'
import { providerKeepsSession } from './index.js'
import { emptyUsage, type TurnHandlers } from './types.js'
import type { Agent, MessageUsage } from '../../shared/types.js'

type AgentLike = Pick<Agent, 'model' | 'autoApproveTools' | 'permissionMode'>

interface Accumulator {
  text: string
  sessionId?: string
  error?: string
  usage: MessageUsage
}

// The module is loaded through a shim so the RED run fails on assertions,
// not on a TypeScript "no exported member" error.
const cli = opencodeModule as unknown as {
  opencodeArgs: (agent: AgentLike, sessionId?: string) => string[]
  applyOpencodeLine: (line: string, acc: Accumulator, handlers: TurnHandlers) => void
}

function handlers(): TurnHandlers & { deltas: string[]; activity: string[]; sessions: string[] } {
  return {
    deltas: [],
    activity: [],
    sessions: [],
    onDelta(text) { this.deltas.push(text) },
    onActivity(line) { this.activity.push(line) },
    onSession(id) { this.sessions.push(id) },
  }
}

function acc(): Accumulator {
  return { text: '', usage: emptyUsage('anthropic/claude-sonnet-4-5') }
}

function event(type: string, part: Record<string, unknown> = {}, sessionID = 'ses_1'): string {
  return JSON.stringify({ type, sessionID, part })
}

test('opencodeArgs uses opencode run with the model and no session on a fresh turn', () => {
  const agent = { model: 'anthropic/claude-sonnet-4-5', autoApproveTools: false, permissionMode: 'dontAsk' } as AgentLike
  const args = cli.opencodeArgs(agent, undefined)
  assert.deepEqual(args.slice(0, 3), ['run', '--format', 'json'])
  assert.ok(args.includes('--model'))
  assert.ok(args.includes('anthropic/claude-sonnet-4-5'))
  assert.ok(!args.includes('--session'))
  assert.ok(!args.includes('--auto'))
})

test('opencodeArgs resumes a session and auto-approves when configured', () => {
  const agent = { model: 'm', autoApproveTools: true, permissionMode: 'dontAsk' } as AgentLike
  const args = cli.opencodeArgs(agent, 'ses_1')
  assert.ok(args.includes('--session'))
  assert.ok(args.includes('ses_1'))
  assert.ok(args.includes('--auto'))
})

test('opencode keeps a resumable session per employee', () => {
  assert.equal(providerKeepsSession('opencode'), true)
})

test('applyOpencodeLine streams text parts with a blank line between them', () => {
  const h = handlers()
  const state = acc()
  cli.applyOpencodeLine(event('text', { type: 'text', text: 'Hello' }), state, h)
  cli.applyOpencodeLine(event('text', { type: 'text', text: 'World' }), state, h)
  assert.equal(state.text, 'Hello\n\nWorld')
  assert.deepEqual(h.deltas, ['Hello', '\n\nWorld'])
})

test('applyOpencodeLine reports tool activity and propagates the session once', () => {
  const h = handlers()
  const state = acc()
  cli.applyOpencodeLine('not json', state, h)
  cli.applyOpencodeLine(event('tool_use', { type: 'tool', tool: 'read' }), state, h)
  cli.applyOpencodeLine(event('step_finish', { type: 'step-finish', reason: 'stop' }), state, h)
  assert.deepEqual(h.activity, ['read'])
  assert.deepEqual(h.sessions, ['ses_1'])
  assert.equal(state.sessionId, 'ses_1')
})

test('applyOpencodeLine accumulates usage and cost from step_finish', () => {
  const h = handlers()
  const state = acc()
  cli.applyOpencodeLine(event('step_finish', {
    type: 'step-finish',
    reason: 'stop',
    cost: 0.001,
    tokens: { input: 10, output: 2, reasoning: 1, cache: { read: 3, write: 4 } },
  }), state, h)
  assert.equal(state.usage.inputTokens, 10)
  assert.equal(state.usage.outputTokens, 2)
  assert.equal(state.usage.cacheReadTokens, 3)
  assert.equal(state.usage.cacheCreationTokens, 4)
  assert.equal(state.usage.costUsd, 0.001)
})
