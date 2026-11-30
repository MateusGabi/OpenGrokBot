import test from 'node:test'
import assert from 'node:assert/strict'
import { API_PRESETS, MODEL_SUGGESTIONS, PROVIDER_KINDS, TOOLS } from '../shared/catalog.js'
import { parseProvider, parseTeam } from './team.js'

test('opencode is a valid provider kind', () => {
  assert.deepEqual(MODEL_SUGGESTIONS.opencode, [])
  assert.ok(PROVIDER_KINDS.some((k) => k.id === 'opencode'))
  const team = parseTeam({
    company: 'T', owner: { id: 'user', name: 'B', title: 'CEO' }, workspace: '.',
    providers: { opencode2: { kind: 'opencode', label: 'Opencode 2', baseUrl: 'https://x/v1', apiKey: 'k' } },
    agents: [], skills: {}, settings: {},
  }, '.')
  assert.equal(team.providers.opencode2?.kind, 'opencode')
})

test('the opencode provider hint advertises per-agent MCP support', () => {
  assert.match(PROVIDER_KINDS.find((k) => k.id === 'opencode')?.hint ?? '', /MCP/)
})

test('an opencode CLI provider does not need a base URL', () => {
  const team = parseTeam({
    company: 'T', owner: { id: 'user', name: 'B', title: 'CEO' }, workspace: '.',
    providers: { opencode2: { kind: 'opencode', label: 'Opencode CLI' } },
    agents: [], skills: {}, settings: {},
  }, '.')
  assert.equal(team.providers.opencode2?.kind, 'opencode')
  assert.equal(team.providers.opencode2?.baseUrl, undefined)
})

test('saving an opencode CLI provider clears a previous API endpoint and key', () => {
  const current = parseProvider({ kind: 'openai', label: 'Old', baseUrl: 'https://old/v1', apiKey: 'secret' }, 'p')
  const body = { kind: 'opencode', label: 'OC', baseUrl: '', apiKey: '' }
  const def = parseProvider({ ...current, ...body, apiKey: body.apiKey }, 'p')
  assert.equal(def.kind, 'opencode')
  assert.equal(def.baseUrl, undefined)
  assert.equal(def.apiKey, undefined)
})

test('the Opencode CLI preset creates a provider that needs no API endpoint', () => {
  const preset = API_PRESETS.find((p) => p.id === 'opencode2')
  assert.ok(preset)
  assert.equal(preset.kind, 'opencode')
  assert.equal(preset.baseUrl, '')
  const team = parseTeam({
    company: 'T', owner: { id: 'user', name: 'B', title: 'CEO' }, workspace: '.',
    providers: { [preset.id]: { kind: preset.kind, label: preset.label, baseUrl: preset.baseUrl } },
    agents: [{ id: 'a', name: 'A', role: 'R', color: '#fff', shape: 'blob', provider: preset.id, model: 'm', effort: 'low', personality: 'p', tools: [], mcpServers: ['github'], approvals: 'auto' }],
    skills: {}, settings: {}, mcpServers: { github: { type: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'] } },
  }, '.')
  assert.equal(team.providers.opencode2?.kind, 'opencode')
  assert.deepEqual(team.agents[0]?.mcpServers, ['github'])
})

test('opencode agent can configure the local tools the provider actually runs', () => {
  assert.deepEqual(TOOLS.filter((t) => t.kinds.includes('opencode')).map((t) => t.id), [
    'Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash', 'WebFetch',
  ])
})
