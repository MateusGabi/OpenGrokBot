import { buildSystemPrompt, buildTurnPrompt, stripSkip } from '../prompt.js'
import { cliVersion, runCli, type CliRun } from './cli.js'
import { emptyUsage, type RunTurnParams, type TurnResult, type TurnHandlers } from './types.js'
import type { Agent, MessageUsage, ProviderDef, ProviderStatus } from '../../shared/types.js'

type AgentLike = Pick<Agent, 'model' | 'autoApproveTools' | 'permissionMode'> & Partial<Pick<Agent, 'tools'>>

export interface CopilotAccumulator {
  text: string
  sessionId?: string
  error?: string
  usage: MessageUsage
  lineOutput: boolean
}

export function copilotArgs(agent: AgentLike, sessionId?: string): string[] {
  const args = ['-p', 'Run the instructions provided on stdin.', '-s', '--no-ask-user', '--output-format', 'json']
  if (agent.model?.trim() && agent.model.trim() !== 'default') {
    args.push('--model', agent.model.trim())
  }
  if (sessionId?.trim()) args.push(`--resume=${sessionId.trim()}`)
  if (agent.autoApproveTools || agent.permissionMode === 'bypassPermissions') args.push('--allow-all')
  if (agent.permissionMode === 'plan') {
    args.push('--available-tools', 'read,glob,grep,web_fetch,web_search')
  } else if (agent.tools && agent.tools.length === 0) {
    args.push('--available-tools')
  } else if (agent.tools) {
    const allowed = agent.tools
      .map((tool) => ({ Read: 'read', Glob: 'glob', Grep: 'grep', Edit: 'edit', Write: 'write', Bash: 'shell', WebSearch: 'web_search', WebFetch: 'web_fetch' })[tool])
      .filter((tool): tool is string => Boolean(tool))
    if (allowed.length > 0) args.push('--available-tools', allowed.join(','))
  }
  return args
}

function authError(message: string): boolean {
  return /401|403|unauthorized|authentication|auth|expired|revoked|not logged in|not signed in|license|subscription|policy denied/i.test(message)
}

function reconnectionError(): string {
  return 'GitHub Copilot is not signed in or the session expired. Run copilot login in a terminal or /login in Copilot CLI.'
}

export async function probeCopilotStatus(
  id: string,
  def: ProviderDef,
  deps: {
    cliVersion: typeof cliVersion
    runCli: typeof runCli
  } = { cliVersion, runCli },
): Promise<ProviderStatus> {
  const base = { id, kind: def.kind }
  const version = await deps.cliVersion('copilot')
  if (!version) {
    return {
      ...base,
      ok: false,
      detail: 'GitHub Copilot CLI not found. Install: npm i -g @github/copilot, then run `copilot login`.',
    }
  }

  const environmentToken = ['COPILOT_GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN']
    .some((name) => Boolean(process.env[name]?.trim()))
  if (environmentToken) {
    return {
      ...base,
      ok: false,
      detail: `${version} · authentication source detected, but Copilot login status is not verified. Run \`copilot login\` to verify.`,
      models: [...new Set(['auto', ...(def.models ?? [])])],
    }
  }

  const checks: Array<{ command: string; args: string[] }> = [
    { command: 'gh', args: ['auth', 'status', '--hostname', 'github.com'] },
  ]
  if (process.platform === 'win32') checks.push({ command: 'cmdkey', args: ['/list:copilot-cli'] })
  else if (process.platform === 'darwin') checks.push({ command: 'security', args: ['find-generic-password', '-s', 'copilot-cli'] })
  else checks.push({ command: 'secret-tool', args: ['search', 'service', 'copilot-cli'] })

  for (const check of checks) {
    try {
      const result = await deps.runCli(check.command, check.args, {
        cwd: process.cwd(),
        env: process.env,
        stdin: '',
        signal: AbortSignal.timeout(10_000),
      })
    } catch {
      // The next credential source or explicit login guidance is tried below.
    }
  }

  return {
    ...base,
    ok: false,
    detail: `${version} · not logged in. Run \`copilot login\` in a terminal.`,
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

export function applyCopilotLine(
  line: string,
  acc: CopilotAccumulator,
  handlers: TurnHandlers,
): void {
  const trimmed = line.trim()
  if (!trimmed) return
  if (!trimmed.startsWith('{')) return

  let event: Record<string, unknown>
  try {
    event = JSON.parse(trimmed) as Record<string, unknown>
  } catch {
    return
  }
  acc.lineOutput = true

  const type = stringValue(event.type) ?? ''
  const data = asRecord(event.data)

  if (/session/i.test(type) && /(start|started|session)/i.test(type)) {
    const id = stringValue(data.sessionId) ?? stringValue(data.session_id) ?? stringValue(event.sessionId)
    if (id && !acc.sessionId) {
      acc.sessionId = id
      handlers.onSession(id)
    }
  }

  if (type === 'assistant.message_delta') {
    const delta = stringValue(data.deltaContent) ?? stringValue(data.delta_content)
    if (delta) {
      acc.text += delta
      handlers.onDelta(delta)
    }
  } else if (type === 'assistant.message') {
    const content = stringValue(data.content) ?? stringValue(data.text)
    if (content) {
      acc.text += acc.text && !acc.text.endsWith('\n\n') ? `\n\n${content}` : content
      handlers.onDelta(content)
    }
  } else if (/tool.*(start|execution)|tool_use/i.test(type)) {
    const title = stringValue(data.title) ?? stringValue(data.toolName) ?? stringValue(data.tool_name) ?? stringValue(data.name)
    if (title) handlers.onActivity(title)
  } else if (type === 'error' || type === 'session.error' || /error/i.test(type)) {
    const error = stringValue(data.message)
      ?? stringValue(data.error)
      ?? stringValue(event.message)
      ?? 'Copilot CLI reported an error.'
    acc.error = authError(error) ? reconnectionError() : error
  }

  const usage = asRecord(data.usage)
  if (typeof usage.input_tokens === 'number') acc.usage.inputTokens = usage.input_tokens
  if (typeof usage.output_tokens === 'number') acc.usage.outputTokens = usage.output_tokens
  if (typeof usage.cache_read_input_tokens === 'number') acc.usage.cacheReadTokens = usage.cache_read_input_tokens
  if (typeof usage.cache_write_input_tokens === 'number') acc.usage.cacheCreationTokens = usage.cache_write_input_tokens
}

export async function runCopilotTurn(
  params: RunTurnParams,
  run: typeof runCli = runCli,
): Promise<TurnResult> {
  const { team, conversation, agent, provider, sessionId, signal, handlers, note, notes } = params
  const started = Date.now()
  const cwd = agent.cwd ?? team.workspace
  const mcpNote = agent.mcpServers.length > 0
    ? ` MCP servers selected for this agent: ${agent.mcpServers.join(', ')}. The direct Copilot CLI runner does not yet inject team MCP servers.`
    : ''
  const stdin = `<system>\n${buildSystemPrompt(team, conversation, agent, mcpNote, notes ?? '')}\n</system>\n\n${buildTurnPrompt(team, conversation, agent, sessionId !== undefined, note)}`
  const acc: CopilotAccumulator = { text: '', usage: emptyUsage(agent.model), lineOutput: false }
  const result = await run('copilot', copilotArgs(agent, sessionId), {
    cwd,
    env: { ...process.env, NO_COLOR: '1' },
    stdin,
    signal,
    onLine: (line) => applyCopilotLine(line, acc, handlers),
  })
  acc.usage.durationMs = Date.now() - started

  if (result.aborted) {
    acc.error = 'Stopped.'
  } else if (result.exitCode !== 0 && !acc.error) {
    const tail = result.stderr.trim().split('\n').slice(-3).join(' ').trim()
    acc.error = authError(tail) ? reconnectionError() : (tail || `copilot exited with code ${result.exitCode}`)
  }

  if (!acc.lineOutput) {
    const text = result.stdout.trim()
    if (text) {
      const resume = text.match(/copilot\s+--resume(?:=|\s+)([^\s]+)/i)
      if (resume?.[1] && !acc.sessionId) {
        acc.sessionId = resume[1]
        handlers.onSession(resume[1])
      }
      if (!/^\s*\{/.test(text)) {
        acc.text = text
        handlers.onDelta(text)
      }
    }
  }

  const finalText = (acc.text.trim().length > 0 ? acc.text : '').trim()
  const out: TurnResult = { text: acc.error ? finalText : stripSkip(finalText), usage: acc.usage }
  if (acc.error) out.error = acc.error
  if (acc.sessionId) out.sessionId = acc.sessionId
  return out
}
