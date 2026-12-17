import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canRead, replyReaders } from './visibility.js'
import type { Agent, Conversation, Message, Team } from './types.js'

function agent(id: string, name: string): Agent {
  return { id, name, role: 'ROLE', color: '#fff', model: 'claude-opus-5', effort: 'low', personality: 'p', tools: [], permissionMode: 'dontAsk', shape: 'blob', mcpServers: [], inheritClaudeSettings: false, autoApproveTools: false, provider: 'claude', muted: false, approvals: 'auto' }
}

const team: Team = {
  company: 'Co',
  owner: { id: 'user', name: 'Mateus', title: 'CEO' },
  workspace: '.',
  agents: [agent('ana', 'Ana'), agent('qa', 'QA'), agent('bruno', 'Bruno')],
  mcpServers: {},
  providers: {},
  settings: { maxMessagesPerRound: 8, maxTurnsPerAgentPerRound: 2, maxTurnsPerReply: 40, groupMode: 'everyone', language: 'auto', notifications: true, autoReview: [] },
  skills: {},
}

function conversation(kind: 'group' | 'dm', memberIds = ['user', 'ana', 'qa', 'bruno']): Conversation {
  return { id: kind === 'group' ? 'group' : 'dm-ana', kind, name: '', memberIds, messages: [], sessions: {} }
}

function replyTo(authorId: string): NonNullable<Message['replyTo']> {
  return { messageId: 'm0', authorId, excerpt: 'the message being answered' }
}

test('a group reply without mentions is readable by its author and the owner only', () => {
  assert.deepEqual(replyReaders(team, conversation('group'), replyTo('ana'), 'thanks!'), ['user', 'ana'])
})

test('a group reply with one mention adds that member to the readers', () => {
  assert.deepEqual(replyReaders(team, conversation('group'), replyTo('ana'), '@QA check this'), ['user', 'ana', 'qa'])
})

test('a group reply with multiple mentions adds every mentioned member once', () => {
  assert.deepEqual(replyReaders(team, conversation('group'), replyTo('ana'), '@QA and @Bruno, @qa again'), ['user', 'ana', 'qa', 'bruno'])
})

test('deleting a mention from the draft removes that member from the readers', () => {
  const withMention = replyReaders(team, conversation('group'), replyTo('ana'), '@QA look')
  const withoutMention = replyReaders(team, conversation('group'), replyTo('ana'), 'look')
  assert.ok(withMention?.includes('qa'))
  assert.deepEqual(withoutMention, ['user', 'ana'])
})

test('a DM reply keeps today behavior and has no restricted audience', () => {
  assert.equal(replyReaders(team, conversation('dm', ['user', 'ana']), replyTo('ana'), '@QA hello'), undefined)
})

test('only the author and the reader list may read a restricted message', () => {
  const message: Message = { id: 'm1', conversationId: 'group', authorId: 'user', text: 'hidden', createdAt: 1, status: 'done', visibleTo: ['user', 'ana'] }
  assert.equal(canRead(message, 'ana'), true)
  assert.equal(canRead(message, 'qa'), false)
  assert.equal(canRead(message, 'bruno'), false)
  assert.equal(canRead(message, 'user'), true)
})

test('an ordinary message has no restricted audience', () => {
  const message: Message = { id: 'm1', conversationId: 'group', authorId: 'user', text: 'hello all', createdAt: 1, status: 'done' }
  assert.equal(canRead(message, 'qa'), true)
})
