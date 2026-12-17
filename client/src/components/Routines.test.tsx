/// <reference types="node" />
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Agent, Conversation, Routine, Team } from '../../../shared/types'
import { Routines } from './Routines'

const ana: Agent = {
  id: 'ana',
  name: 'Ana',
  role: 'Engineer',
  color: '#2f7ef5',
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
  company: 'Acme',
  owner: { id: 'user', name: 'Owner', title: 'Founder' },
  workspace: '.',
  agents: [ana],
  providers: { claude: { kind: 'claude', label: 'Claude' } },
  mcpServers: {},
  skills: {},
  settings: { maxMessagesPerRound: 6, maxTurnsPerAgentPerRound: 2, maxTurnsPerReply: 40, groupMode: 'smart', language: 'auto', notifications: false, autoReview: [] },
}

const conversations: Conversation[] = [{ id: 'dm-ana', kind: 'dm', name: 'Ana', memberIds: ['user', 'ana'], messages: [], sessions: {} }]

function routine(patch: Partial<Routine> = {}): Routine {
  return {
    id: 'r1',
    name: 'Status do projeto',
    agentId: 'ana',
    conversationId: 'dm-ana',
    cron: '0 10 * * 1',
    instruction: 'me lembre toda segunda do status do projeto',
    enabled: false,
    createdAt: 1,
    runs: [],
    status: 'pending_review',
    frequency: 'Every Monday at 10:00',
    ...patch,
  }
}

function render(routines: Routine[]): string {
  return renderToStaticMarkup(createElement(Routines, { team, conversations, routines }))
}

test('a pending review offers Approve and Discard, and hides Run now', () => {
  const html = render([routine()])
  assert.match(html, /pending review/)
  assert.match(html, />Approve</)
  assert.match(html, />Discard</)
  assert.match(html, /will not run before that/)
  assert.doesNotMatch(html, /Run now/)
  assert.doesNotMatch(html, />Edit</)
})

test('an active routine keeps the normal Run now controls and has no approval buttons', () => {
  const html = render([routine({ status: 'active', enabled: true })])
  assert.match(html, /Run now/)
  assert.match(html, /Pause/)
  assert.doesNotMatch(html, />Approve</)
  assert.doesNotMatch(html, />Discard</)
})