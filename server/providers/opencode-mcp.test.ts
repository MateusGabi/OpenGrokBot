import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import * as module from './opencode-mcp.js'
import type { Agent, Team } from '../../shared/types.js'

// The module is loaded through a shim so the RED run fails on assertions,
// not on a TypeScript "no exported member" error.
const mcp = module as unknown as {
    opencodeMcpConfig: (team: Team, agent: Agent) => { config: Record<string, unknown>; secrets: Record<string, string> }
    prepareOpencodeMcp: (team: Team, agent: Agent) => Promise<{
        args: string[]
        env: NodeJS.ProcessEnv
        dispose: () => Promise<void>
    } | undefined>
}

function team(): Team {
    return {
        mcpServers: {
            mcp1: { type: 'stdio', command: 'node', args: ['srv.mjs'], env: { TOKEN: 'super-secret' } },
            mcp2: { type: 'http', url: 'https://example.com/mcp', headers: { Authorization: 'Bearer abc' } },
            mcp3: { type: 'sse', url: 'https://example.com/events' },
        },
    } as unknown as Team
}

function agent(ids: string[]): Agent {
    return { id: 'a', mcpServers: ids } as unknown as Agent
}

test('opencodeMcpConfig maps only the servers selected by the agent and keeps secrets out of the config', () => {
    const { config, secrets } = mcp.opencodeMcpConfig(team(), agent(['mcp1', 'mcp2']))
    const servers = (config as { mcp: { servers: Record<string, unknown> } }).mcp.servers

    assert.deepEqual(Object.keys(servers), ['ogb_mcp1', 'ogb_mcp2'])
    assert.deepEqual(servers.ogb_mcp1, {
        type: 'local',
        command: ['node', 'srv.mjs'],
        environment: { TOKEN: '{env:OGB_MCP_0_0}' },
    })
    assert.deepEqual(servers.ogb_mcp2, {
        type: 'remote',
        url: 'https://example.com/mcp',
        headers: { Authorization: '{env:OGB_MCP_1_0}' },
    })
    assert.deepEqual(secrets, { OGB_MCP_0_0: 'super-secret', OGB_MCP_1_0: 'Bearer abc' })
    assert.ok(!JSON.stringify(config).includes('super-secret'))
    assert.ok(!JSON.stringify(config).includes('Bearer abc'))
})

test('opencodeMcpConfig with no selected servers produces an empty config', () => {
    assert.deepEqual(mcp.opencodeMcpConfig(team(), agent([])), { config: {}, secrets: {} })
})

test('prepareOpencodeMcp writes an isolated config and removes it on dispose', async () => {
    const first = await mcp.prepareOpencodeMcp(team(), agent(['mcp1', 'mcp2']))
    const second = await mcp.prepareOpencodeMcp(team(), agent(['mcp1', 'mcp2']))
    assert.ok(first && second)
    assert.deepEqual(first.args, ['--standalone'])

    const firstPath = first.env.OPENCODE_CONFIG!
    const secondPath = second.env.OPENCODE_CONFIG!
    assert.notEqual(firstPath, secondPath)
    assert.match(firstPath, /opencode\.json$/)
    assert.ok(existsSync(firstPath))
    assert.deepEqual(JSON.parse(readFileSync(firstPath, 'utf8')), mcp.opencodeMcpConfig(team(), agent(['mcp1', 'mcp2'])).config)
    assert.equal(first.env.OGB_MCP_0_0, 'super-secret')
    assert.equal(first.env.OGB_MCP_1_0, 'Bearer abc')

    await first.dispose()
    await second.dispose()
    assert.ok(!existsSync(firstPath))
    assert.ok(!existsSync(secondPath))
})

test('prepareOpencodeMcp skips config creation when the agent has no servers', async () => {
    assert.equal(await mcp.prepareOpencodeMcp(team(), agent([])), undefined)
})
