import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import * as opencodeModule from './opencode.js'
import { runOpencodeTurn } from './opencode.js'
import { parseTeam } from '../team.js'
import { providerKeepsSession } from './index.js'
import { emptyUsage, type TurnHandlers, type RunTurnParams } from './types.js'
import type { CliRun } from './cli.js'
import type { Agent, MessageUsage } from '../../shared/types.js'

type CliRunner = (command: string, args: string[], opts: {
  cwd: string
  env: NodeJS.ProcessEnv
  stdin: string
  signal: AbortSignal
  onLine?: (line: string) => void
}) => Promise<CliRun>

function turnParams(sessionId?: string, withMcp = false): RunTurnParams {
  const team = parseTeam({
    company: 'T', owner: { id: 'user', name: 'Boss', title: 'CEO' }, workspace: '.',
    providers: { oc: { kind: 'opencode', label: 'OC' } },
    mcpServers: withMcp ? { notion: { type: 'http', url: 'https://example.com/mcp' } } : {},
    agents: [{ id: 'a', name: 'A', role: 'R', color: '#fff', shape: 'blob', provider: 'oc', model: 'default', effort: 'low', personality: 'You are A.', tools: [], mcpServers: withMcp ? ['notion'] : [] }],
    skills: {}, settings: {},
  }, '.')
  return {
    team,
    conversation: {
      id: 'c', kind: 'dm', name: 'c', memberIds: ['user', 'a'], sessions: {},
      messages: [{ id: 'm1', conversationId: 'c', authorId: 'user', text: 'مرحبا\nworld', createdAt: 1, status: 'done' }],
    },
    agent: team.agents[0]!, provider: team.providers.oc!, sessionId,
    signal: new AbortController().signal, handlers: { onDelta() {}, onActivity() {}, onSession() {} },
  }
}

function stub(lines: string[], result: Partial<CliRun> = {}): { run: CliRunner; calls: { command: string; args: string[]; stdin: string; cwd: string; env: NodeJS.ProcessEnv }[] } {
  const calls: { command: string; args: string[]; stdin: string; cwd: string; env: NodeJS.ProcessEnv }[] = []
  return {
    calls,
    run: async (command, args, opts) => {
      calls.push({ command, args, stdin: opts.stdin, cwd: opts.cwd, env: opts.env })
      for (const line of lines) opts.onLine?.(line)
      return { exitCode: 0, stdout: lines.join('\n'), stderr: '', aborted: false, ...result }
    },
  }
}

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

test('opencodeArgs omits model references the CLI rejects', () => {
  for (const model of ['default', 'claude-opus-5', '']) {
    const agent = { model, autoApproveTools: false, permissionMode: 'dontAsk' } as AgentLike
    const args = cli.opencodeArgs(agent, undefined)
    assert.ok(!args.includes('--model'), `unexpected --model for ${model}`)
  }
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
  assert.equal(state.usage.outputTokens, 3)
  assert.equal(state.usage.cacheReadTokens, 3)
  assert.equal(state.usage.cacheCreationTokens, 4)
  assert.equal(state.usage.costUsd, 0.001)
})

test('runOpencodeTurn sends persona and transcript on stdin and returns the CLI session', async () => {
  const fx = stub([event('text', { type: 'text', text: 'Hello' }, 'ses_cli')])
  const deltas: string[] = []
  const sessions: string[] = []
  const p = turnParams()
  const result = await runOpencodeTurn({ ...p, handlers: { ...p.handlers, onDelta: (t) => deltas.push(t), onSession: (id) => sessions.push(id) } }, fx.run)

  assert.equal(fx.calls[0]!.command, 'opencode')
  assert.deepEqual(fx.calls[0]!.args.slice(0, 3), ['run', '--format', 'json'])
  assert.ok(!fx.calls[0]!.args.includes('--model'))
  assert.match(fx.calls[0]!.stdin, /<system>\nYou are A\./)
  assert.match(fx.calls[0]!.stdin, /مرحبا\nworld/)
  assert.equal(result.text, 'Hello')
  assert.equal(result.sessionId, 'ses_cli')
  assert.deepEqual(deltas, ['Hello'])
  assert.deepEqual(sessions, ['ses_cli'])

  await runOpencodeTurn(turnParams('ses_cli'), fx.run)
  assert.deepEqual(fx.calls[1]!.args.slice(3), ['--session', 'ses_cli'])
})

test('runOpencodeTurn turns a CLI auth error into a login instruction', async () => {
  const fx = stub([JSON.stringify({ type: 'error', sessionID: '', error: { type: 'unknown', message: 'not authenticated' } })])
  const result = await runOpencodeTurn(turnParams(), fx.run)
  assert.match(result.error ?? '', /not signed in/)
  assert.match(result.error ?? '', /opencode auth login/)
})

test('runOpencodeTurn reports a stopped turn without a CLI error', async () => {
  const fx = stub([event('text', { type: 'text', text: 'partial' })], { aborted: true })
  const result = await runOpencodeTurn(turnParams(), fx.run)
  assert.equal(result.error, 'Stopped.')
  assert.equal(result.text, 'partial')
})

test('runOpencodeTurn injects the agent MCPs with a private config and a standalone CLI', async () => {
  const fx = stub([event('text', { type: 'text', text: 'ok' })])
  await runOpencodeTurn(turnParams(undefined, true), fx.run)

  const call = fx.calls[0]!
  assert.ok(call.args.includes('--standalone'))
  const configPath = call.env.OPENCODE_CONFIG
  assert.ok(configPath)
  assert.match(call.stdin, /MCP tools from: notion/)
  assert.ok(!existsSync(configPath))
})

test('runOpencodeTurn leaves the CLI invocation untouched when the agent has no MCPs', async () => {
  const fx = stub([])
  await runOpencodeTurn(turnParams(), fx.run)
  assert.ok(!fx.calls[0]!.args.includes('--standalone'))
  assert.equal(fx.calls[0]!.env.OPENCODE_CONFIG, undefined)
  assert.ok(!fx.calls[0]!.stdin.includes('MCP tools from:'))
})

test('runOpencodeTurn removes the private config even when the turn is aborted', async () => {
  const fx = stub([], { aborted: true })
  await runOpencodeTurn(turnParams(undefined, true), fx.run)
  assert.ok(fx.calls[0]!.env.OPENCODE_CONFIG)
  assert.ok(!existsSync(fx.calls[0]!.env.OPENCODE_CONFIG!))
})

test('runOpencodeTurn explains selected MCP servers that are missing from the team config', async () => {
  const p = turnParams(undefined, true)
  const fx = stub([])
  await runOpencodeTurn({ ...p, agent: { ...p.agent, mcpServers: ['gone'] } }, fx.run)
  assert.match(fx.calls[0]!.stdin, /MCP servers gone are not configured in this team/)
  assert.ok(!fx.calls[0]!.args.includes('--standalone'))
})

test('applyOpencodeLine reports injected MCP tool activity', () => {
  const h = handlers()
  cli.applyOpencodeLine(event('tool_use', { type: 'tool', tool: 'mcp__ogb_notion__ping' }), acc(), h)
  assert.deepEqual(h.activity, ['mcp__ogb_notion__ping'])
})
