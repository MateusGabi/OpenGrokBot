import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Account } from './account.js'
import { Approvals } from './approvals.js'
import type { Memory } from './memory.js'
import { Orchestrator } from './orchestrator.js'
import { Store } from './store.js'
import type { RunTurnParams, TurnResult } from './providers/types.js'
import type { Agent, Message, Team } from '../shared/types.js'

function agent(id: string, name: string): Agent {
  return { id, name, role: 'ROLE', color: '#fff', model: 'claude-opus-5', effort: 'low', personality: 'p', tools: [], permissionMode: 'dontAsk', shape: 'blob', mcpServers: [], inheritClaudeSettings: false, autoApproveTools: false, provider: 'claude', muted: false, approvals: 'auto' }
}

const ana = agent('ana', 'Ana')
const qa = agent('qa', 'QA')
const team: Team = {
  company: 'Co',
  owner: { id: 'user', name: 'Owner', title: 'CEO' },
  workspace: '.',
  agents: [ana, qa],
  providers: { claude: { kind: 'claude', label: 'Claude' } },
  mcpServers: {},
  skills: {},
  settings: { maxMessagesPerRound: 8, maxTurnsPerAgentPerRound: 2, maxTurnsPerReply: 40, groupMode: 'everyone', language: 'auto', notifications: false, autoReview: [] },
}

function replyTo(authorId: string): NonNullable<Message['replyTo']> {
  return { messageId: 'm0', authorId, excerpt: 'the message being answered' }
}

function harness(): { dir: string; store: Store; orchestrator: Orchestrator; spoke: string[]; cleanup: () => void } {
  const dir = mkdtempSync(path.join(tmpdir(), 'ogb-reply-scope-'))
  const store = new Store(dir)
  store.seed(team)
  const memory = { read: () => '', update: async () => {} } as unknown as Memory
  const spoke: string[] = []
  const run = async (params: RunTurnParams): Promise<TurnResult> => {
    spoke.push(params.agent.id)
    return { text: '' }
  }
  const orchestrator = new Orchestrator(() => team, store, new Account(path.join(dir, 'account.json')), new Approvals(), memory, () => false, { runTurn: run })
  return { dir, store, orchestrator, spoke, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

async function idle(orchestrator: Orchestrator, conversationId: string): Promise<void> {
  const deadline = Date.now() + 4000
  while (orchestrator.isBusy(conversationId)) {
    if (Date.now() > deadline) throw new Error('timed out waiting for the round')
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
}

test('a restricted group reply is stored with the replied author and mentions as readers', async (t) => {
  const h = harness()
  t.after(h.cleanup)

  const message = h.orchestrator.post('group', 'thanks @QA', { replyTo: replyTo('ana'), restricted: true })
  assert.deepEqual(message.visibleTo, ['user', 'ana', 'qa'])
  await idle(h.orchestrator, 'group')
  assert.deepEqual(h.spoke, ['ana', 'qa'], 'the reply is queued for the author it answers plus the direct mention')
})

test('an ordinary group post has no restricted audience', async (t) => {
  const h = harness()
  t.after(h.cleanup)

  const message = h.orchestrator.post('group', 'hello all')
  assert.equal(message.visibleTo, undefined)
  await idle(h.orchestrator, 'group')
})

test('a DM reply keeps its whole audience, as today', async (t) => {
  const h = harness()
  t.after(h.cleanup)

  const message = h.orchestrator.post('dm-ana', 'thanks!', { replyTo: replyTo('ana') })
  assert.equal(message.visibleTo, undefined)
  await idle(h.orchestrator, 'dm-ana')
})
