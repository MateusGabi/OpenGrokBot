import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTeam } from '../team.js'
import { emptyUsage, type RunTurnParams, type TurnHandlers } from './types.js'
import type { CliRun } from './cli.js'
import { applyCopilotLine, copilotArgs, runCopilotTurn } from './copilot.js'
import { providerKeepsSession } from './index.js'
import type { Agent } from '../../shared/types.js'

type AgentLike = Pick<Agent, 'model' | 'autoApproveTools' | 'permissionMode'>

interface CopilotAccumulator {
  text: string
  sessionId?: string
  error?: string
  usage: ReturnType<typeof emptyUsage>
  lineOutput: boolean
}

function turnParams(sessionId?: string): RunTurnParams {
  const team = parseTeam({
    company: 'T', owner: { id: 'user', name: 'Boss', title: 'CEO' }, workspace: '.',
    providers: { copilot: { kind: 'copilot', label: 'GitHub Copilot' } },
    mcpServers: {}, agents: [{
      id: 'a', name: 'A', role: 'R', color: '#fff', shape: 'blob',
      provider: 'copilot', model: 'auto', effort: 'low', personality: 'You are A.',
      tools: ['Read', 'Grep'], mcpServers: [],
    }],
    skills: {}, settings: {},
  }, '.')
  return {
    team,
    conversation: {
      id: 'c', kind: 'dm', name: 'c', memberIds: ['user', 'a'], sessions: {},
      messages: [{ id: 'm1', conversationId: 'c', authorId: 'user', text: 'مرحبا', createdAt: 1, status: 'done' }],
    },
    agent: team.agents[0]!, provider: team.providers.copilot!, sessionId,
    signal: new AbortController().signal,
    handlers: { onDelta() {}, onActivity() {}, onSession() {} },
  }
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

function accumulator(): CopilotAccumulator {
  return { text: '', usage: emptyUsage('auto'), lineOutput: false }
}

test('copilotArgs builds a fresh silent JSON prompt with an explicit model', () => {
  const agent = { model: 'auto', autoApproveTools: false, permissionMode: 'dontAsk' } as AgentLike
  const args = copilotArgs(agent)
  assert.ok(args.includes('-p'))
  assert.ok(args.includes('-s'))
  assert.ok(args.includes('--no-ask-user'))
  assert.ok(args.includes('--output-format'))
  assert.ok(args.includes('json'))
  assert.ok(args.includes('--model'))
  assert.ok(args.includes('auto'))
  assert.ok(!args.some((arg) => arg.startsWith('--resume=')))
})

test('copilotArgs omits default models and resumes a verified session', () => {
  for (const model of ['default', '', '   ']) {
    const agent = { model, autoApproveTools: false, permissionMode: 'dontAsk' } as AgentLike
    assert.ok(!copilotArgs(agent).includes('--model'))
  }
  const agent = { model: 'gpt-5.6-sol', autoApproveTools: false, permissionMode: 'dontAsk' } as AgentLike
  assert.ok(copilotArgs(agent, 'abc1234').includes('--resume=abc1234'))
  assert.ok(!copilotArgs(agent, '  ').includes('--resume'))
})

test('applyCopilotLine streams text deltas and ignores invalid JSON', () => {
  const h = handlers()
  const acc = accumulator()
  applyCopilotLine('not json', acc, h)
  applyCopilotLine(JSON.stringify({ type: 'assistant.message_delta', data: { deltaContent: 'Hello' } }), acc, h)
  applyCopilotLine(JSON.stringify({ type: 'assistant.message_delta', data: { deltaContent: ' world' } }), acc, h)
  assert.equal(acc.text, 'Hello world')
  assert.deepEqual(h.deltas, ['Hello', ' world'])
})

test('applyCopilotLine propagates tool activity and a session ID', () => {
  const h = handlers()
  const acc = accumulator()
  applyCopilotLine(JSON.stringify({ type: 'tool.execution_start', data: { toolName: 'Bash', title: 'Run tests' } }), acc, h)
  applyCopilotLine(JSON.stringify({ type: 'session.start', data: { sessionId: 'session-123' } }), acc, h)
  assert.deepEqual(h.activity, ['Run tests'])
  assert.deepEqual(h.sessions, ['session-123'])
  assert.equal(acc.sessionId, 'session-123')
})

test('applyCopilotLine maps authentication failures to reconnection guidance', () => {
  const h = handlers()
  const acc = accumulator()
  applyCopilotLine(JSON.stringify({ type: 'error', data: { message: '401 Unauthorized: authentication failed' } }), acc, h)
  assert.match(acc.error ?? '', /not signed in or the session expired/)
  assert.match(acc.error ?? '', /copilot login/)
})

test('runCopilotTurn sends the prompt on stdin and preserves partial text', async () => {
  const calls: { command: string; args: string[]; stdin: string }[] = []
  const run = async (command: string, args: string[], opts: { stdin: string; onLine?: (line: string) => void }): Promise<CliRun> => {
    calls.push({ command, args, stdin: opts.stdin })
    const line = JSON.stringify({ type: 'assistant.message_delta', data: { deltaContent: 'Result' } })
    opts.onLine?.(line)
    return {
      exitCode: 0,
      stdout: JSON.stringify({ type: 'assistant.message_delta', data: { deltaContent: 'Result' } }),
      stderr: '',
      aborted: false,
    }
  }
  const result = await runCopilotTurn(turnParams(), run)
  assert.equal(result.text, 'Result')
  assert.equal(calls[0]?.command, 'copilot')
  assert.match(calls[0]?.stdin ?? '', /مرحبا/)
})

test('runCopilotTurn reports exit failures and aborted turns', async () => {
  const failed = await runCopilotTurn(turnParams(), async () => ({
    exitCode: 1, stdout: '', stderr: 'authentication failed', aborted: false,
  }))
  assert.match(failed.error ?? '', /not signed in or the session expired/)

  const stopped = await runCopilotTurn(turnParams(), async () => ({
    exitCode: null, stdout: '', stderr: '', aborted: true,
  }))
  assert.equal(stopped.error, 'Stopped.')
})

test('copilot keeps a resumable session per employee', () => {
  assert.equal(providerKeepsSession('copilot'), true)
})
