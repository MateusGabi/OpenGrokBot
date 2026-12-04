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

test('copilot is a valid provider kind without an API key or base URL', () => {
  assert.deepEqual(MODEL_SUGGESTIONS.copilot, ['auto'])
  assert.ok(PROVIDER_KINDS.some((k) => k.id === 'copilot'))

  const team = parseTeam({
    company: 'T', owner: { id: 'user', name: 'B', title: 'CEO' }, workspace: '.',
    providers: { copilot: { kind: 'copilot', label: 'GitHub Copilot' } },
    agents: [], skills: {}, settings: {},
  }, '.')

  assert.equal(team.providers.copilot?.kind, 'copilot')
  assert.equal(team.providers.copilot?.baseUrl, undefined)
  assert.equal(team.providers.copilot?.apiKey, undefined)
})

test('saving a copilot provider clears a previous API endpoint and key', () => {
  const current = parseProvider({ kind: 'openai', label: 'Old', baseUrl: 'https://old/v1', apiKey: 'secret' }, 'p')
  const def = parseProvider({ ...current, kind: 'copilot', label: 'GitHub Copilot', baseUrl: '', apiKey: '' }, 'p')
  assert.equal(def.kind, 'copilot')
  assert.equal(def.baseUrl, undefined)
  assert.equal(def.apiKey, undefined)
})

test('copilot agent exposes local tools supported by the direct CLI runner', () => {
  assert.deepEqual(TOOLS.filter((t) => t.kinds.includes('copilot')).map((t) => t.id), [
    'Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash', 'WebSearch', 'WebFetch',
  ])
})
