export type PermissionMode = 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'dontAsk'
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type AvatarShape =
  | 'blob'
  | 'round'
  | 'triangle'
  | 'hex'
  | 'drop'
  | 'pebble'
  | 'squircle'
  | 'egg'
  | 'capsule'
  | 'cloud'
  | 'barrel'
  | 'bean'
  | 'gumdrop'

/** How an employee's eyes are drawn. Missing means `pill`, so old teams keep their face. */
export type AvatarEyes = 'pill' | 'tilted' | 'happy' | 'shut'

export type McpServerDef =
  | { type: 'stdio'; command: string; args?: string[]; env?: Record<string, string> }
  | { type: 'http' | 'sse'; url: string; headers?: Record<string, string> }

/**
 * Where an employee's brain runs.
 * - claude: Claude Code via the Agent SDK. Your Claude subscription login by default, or an API key.
 * - codex:  OpenAI Codex CLI (`codex exec`). Your ChatGPT/Codex subscription login.
 * - gemini: Google Gemini CLI. Your Google account (the same one Antigravity uses).
 * - openai: any OpenAI-compatible chat API: Kimi/Moonshot, OpenRouter, DeepSeek, Groq, xAI, Ollama…
 */
export type ProviderKind = 'claude' | 'codex' | 'gemini' | 'copilot' | 'openai' | 'opencode'

export interface ProviderDef {
  kind: ProviderKind
  label: string
  /** API key. For `claude` it switches from subscription login to API billing. */
  apiKey?: string
  /** Base URL for `openai` providers (e.g. https://api.moonshot.ai/v1). */
  baseUrl?: string
  /** Model ids offered in the picker. Free text is always allowed. */
  models?: string[]
  /**
   * Max outbound calls this provider may run at once. Extra calls wait in a FIFO
   * queue. Old team files without it use the default of 3.
   */
  maxConcurrent?: number
}

export interface Agent {
  id: string
  name: string
  role: string
  /** Short badge shown next to the name in the sidebar (e.g. "Backend"). */
  department?: string
  /** One line: what this employee owns and answers for. Drives routing and stays-in-lane behavior. */
  scope?: string
  color: string
  shape: AvatarShape
  /** Eye style. Missing means `pill` (the face every existing employee already has). */
  eyes?: AvatarEyes
  /** Key into team.providers. Defaults to "claude". */
  provider: string
  model: string
  effort: Effort
  personality: string
  tools: string[]
  permissionMode: PermissionMode
  /** Working directory for tools. Defaults to the team workspace. */
  cwd?: string
  /** Names of team-level MCP servers this employee can use (claude and opencode providers). */
  mcpServers: string[]
  /** Load the owner's own Claude Code user settings (MCP servers, plugins, skills, CLAUDE.md). */
  inheritClaudeSettings: boolean
  /** Approve every tool call (including MCP tools) without prompting. */
  autoApproveTools: boolean
  /** Muted employees only speak in a group when mentioned. */
  muted: boolean
  /**
   * auto: listed tools run without asking (default).
   * ask-dangerous: Bash, Write and Edit stop for your approval in the chat.
   * ask-all: every tool call stops for approval.
   */
  approvals: ApprovalPolicy
}

export type ApprovalPolicy = 'auto' | 'ask-dangerous' | 'ask-all'

/** A personal auto-review rule. "require" wins over "allow" when both match. */
export interface AutoReviewRule {
  id: string
  action: 'allow' | 'require'
  /** Tool name (Read, Bash, Write, mcp__github__create_issue…) or * for any. */
  tool: string
  /** Optional substring that must appear in the tool input (e.g. "rm -rf", "production"). */
  match?: string
}

export interface Skill {
  name: string
  description: string
  /** Instructions inserted into the message when the skill is invoked with /name. */
  body: string
}

export interface Attachment {
  name: string
  /** Absolute path on this machine (under data/uploads). */
  path: string
  mime: string
  size: number
}

export interface RoutineRun {
  at: number
  status: 'ok' | 'error' | 'skipped'
  durationMs: number
  messageId?: string
  error?: string
}

/** A detector suggestion waits for the owner's approval and never runs before it (MGM-277). */
export type RoutineStatus = 'active' | 'pending_review'

/** The recurring request found by the local keyword heuristic. */
export interface RoutineOpportunity {
  /** Draft name for the routine panel. */
  name: string
  /** What the employee should do when the routine runs. */
  instruction: string
  /** Inferred 5-field cron. */
  cron: string
  /** Human-readable inferred frequency. */
  frequency: string
  /** Keywords that matched, for diagnostics. */
  keywords: string[]
  /** Fingerprint used to avoid creating the same suggestion twice. */
  signature: string
  /** Owner message that triggered the detection. */
  sourceMessageId: string
}

/** Where a routine came from. Legacy/manual routines have no source. */
export type RoutineSource = 'manual' | 'detector'

export interface Routine {
  id: string
  name: string
  agentId: string
  conversationId: string
  /** 5-field cron in the server's local time zone, or empty for trigger-only routines. */
  cron: string
  instruction: string
  enabled: boolean
  createdAt: number
  lastRunAt?: number
  nextRunAt?: number
  runs: RoutineRun[]
  /** Missing means active, so routines saved before MGM-277 keep running. */
  status?: RoutineStatus
  source?: RoutineSource
  /** Owner message that produced a detector suggestion. */
  sourceMessageId?: string
  /** Stable fingerprint of the detected request, used to avoid duplicate suggestions. */
  sourceSignature?: string
  /** Human-readable frequency inferred by the detector (e.g. "Every Monday at 10:00"). */
  frequency?: string
}

export interface ApprovalRequest {
  id: string
  conversationId: string
  agentId: string
  tool: string
  summary: string
  input: Record<string, unknown>
  createdAt: number
}

export interface Owner {
  id: 'user'
  name: string
  title: string
}

export type GroupMode = 'smart' | 'everyone' | 'mentions-only'
export type ReplyLanguage = 'auto' | 'ar' | 'en'

export interface TeamSettings {
  /** Max employee messages per owner message in a group. */
  maxMessagesPerRound: number
  /** Max times one employee may speak per round. */
  maxTurnsPerAgentPerRound: number
  /** Max agentic tool-loop turns inside one employee reply. */
  maxTurnsPerReply: number
  /** smart: a fast router picks the 1-3 relevant employees. everyone: all unmuted members reply. mentions-only: only the first member replies unless someone is mentioned. */
  groupMode: GroupMode
  /** Language employees reply in. auto = mirror the owner. */
  language: ReplyLanguage
  /** Desktop notifications when an employee finishes a reply. */
  notifications: boolean
  autoReview: AutoReviewRule[]
}

export interface Team {
  company: string
  owner: Owner
  workspace: string
  agents: Agent[]
  providers: Record<string, ProviderDef>
  mcpServers: Record<string, McpServerDef>
  skills: Record<string, Skill>
  settings: TeamSettings
}

export type MessageStatus = 'streaming' | 'done' | 'error'

export interface MessageUsage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheCreationTokens: number
  costUsd: number
  durationMs: number
  numTurns: number
  model: string
}

export interface Message {
  id: string
  conversationId: string
  authorId: string
  text: string
  createdAt: number
  status: MessageStatus
  /** Short tool-activity lines shown under a streaming bubble (e.g. "Read server/index.ts"). */
  activity?: string[]
  usage?: MessageUsage
  attachments?: Attachment[]
  replyTo?: { messageId: string; authorId: string; excerpt: string }
  /**
   * A group reply with restricted visibility (MGM-279). When present, only these members
   * (always including the owner) and the author read the full text; everyone else gets a
   * notification without the content. DMs and ordinary group posts have no `visibleTo`.
   */
  visibleTo?: string[]
  /** A rest announcement for a transient failure, not a turn outcome (MGM-273). */
  resting?: boolean
  /** Present while this turn is waiting for a provider slot (MGM-274). */
  queue?: ProviderQueueState
}

/** Why a turn is waiting for a provider slot, shown in the conversation. */
export interface ProviderQueueState {
  providerId: string
  providerLabel: string
  /** 1-based place in the waiting line. */
  position: number
  /** Items ahead of this one in the line. */
  ahead: number
  /** Calls currently running for this provider. */
  active: number
  limit: number
  waitingSince: number
  /** One line for the message meta (provider, load and position). */
  reason: string
}

export type ConversationKind = 'group' | 'dm'

export interface Conversation {
  id: string
  kind: ConversationKind
  name: string
  memberIds: string[]
  messages: Message[]
  /** Provider session id per agent, so each employee keeps memory of this conversation. */
  sessions: Record<string, string>
  /** Usage from turns that produced no visible message (the employee chose to stay silent). */
  silent?: { agentId: string; usage: MessageUsage; at: number }[]
  pinned?: boolean
  hidden?: boolean
  createdAt?: number
}

/** Where an employee turn is in its short life, as the tasks panel shows it (MGM-280). */
export type TaskStatus = 'queued' | 'running' | 'done' | 'error'

/**
 * One employee turn seen from the outside: what is being done, by whom, how far along
 * it is. It is a progress view, not a copy of the conversation, so it never carries the
 * answer's body — only a one-line summary (MGM-280).
 */
export interface BackgroundTask {
  id: string
  conversationId: string
  agentId: string
  /** Short line about the activity, taken from the request that started the turn. */
  title: string
  status: TaskStatus
  /** Epoch ms when the turn was accepted, including any wait for a provider slot. */
  startedAt: number
  /** Epoch ms when the turn reached done or error. */
  finishedAt?: number
  /** One-line progress note: the last step while running, or a short outcome. */
  detail: string
  /** Present while the turn waits for a provider slot (MGM-274). */
  queue?: ProviderQueueState
  /** Final reply message id, so the panel can open the conversation at the answer. */
  messageId?: string
}

/** A turn that failed transiently and is waiting before retrying (MGM-273). */
export interface RestingState {
  conversationId: string
  agentId: string
  /** When the agent wakes up and retries (epoch ms). */
  until: number
  /** 1-based break cycle, capped at maxCycles. */
  cycle: number
  maxCycles: number
}

export interface UsageTotals {
  messages: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheCreationTokens: number
  costUsd: number
}

export interface UsageSummary {
  byAgent: Record<string, UsageTotals>
  byConversation: Record<string, UsageTotals>
  byModel: Record<string, UsageTotals>
  total: UsageTotals
}

export type RateLimitType = 'five_hour' | 'seven_day' | 'seven_day_opus' | 'seven_day_sonnet' | 'seven_day_overage_included' | 'overage'

export interface RateLimitWindow {
  type: RateLimitType
  status: 'allowed' | 'allowed_warning' | 'rejected'
  /** 0..1 fraction of the window already used, when reported. */
  utilization?: number
  resetsAt?: number
  updatedAt: number
}

export interface AccountStatus {
  /** How Claude Code authenticated the last time an employee spoke (e.g. "none" = subscription login). */
  authSource?: string
  claudeCodeVersion?: string
  windows: Partial<Record<RateLimitType, RateLimitWindow>>
  updatedAt?: number
}

/** Live semaphore state for one provider. */
export interface ProviderLoad {
  active: number
  queued: number
  limit: number
  /** Set after a transient provider error; queued calls wait it out. */
  backoffUntil?: number
}

export interface ProviderStatus {
  id: string
  kind: ProviderKind
  ok: boolean
  detail: string
  models?: string[]
  load?: ProviderLoad
}

export interface AppState {
  team: Team
  conversations: Conversation[]
  /** Conversation ids that currently have a round running. */
  busy: string[]
  usage: UsageSummary
  account: AccountStatus
  routines: Routine[]
  approvals: ApprovalRequest[]
  /** Employees currently resting before an automatic retry. */
  resting: RestingState[]
  /** Turns running or finished in this session, as the tasks panel shows them (MGM-280). */
  tasks: BackgroundTask[]
}

export type ServerEvent =
  | { type: 'message:start'; message: Message }
  | { type: 'message:delta'; conversationId: string; messageId: string; delta: string }
  | { type: 'message:activity'; conversationId: string; messageId: string; line: string }
  | { type: 'message:queue'; conversationId: string; messageId: string; queue: ProviderQueueState | null }
  | { type: 'message:done'; message: Message }
  | { type: 'message:remove'; conversationId: string; messageId: string }
  | { type: 'typing'; conversationId: string; agentId: string; on: boolean }
  | { type: 'round'; conversationId: string; running: boolean }
  | { type: 'usage'; usage: UsageSummary }
  | { type: 'account'; account: AccountStatus }
  | { type: 'team'; team: Team; conversations: Conversation[] }
  | { type: 'approval:request'; request: ApprovalRequest }
  | { type: 'approval:resolved'; id: string; allowed: boolean }
  | { type: 'routines'; routines: Routine[] }
  | { type: 'resting'; resting: RestingState }
  | { type: 'resting:end'; conversationId: string; agentId: string }
  | { type: 'task:update'; task: BackgroundTask }
  | { type: 'tasks:remove'; ids: string[] }

export interface VersionInfo {
  current: string
  latest: string | null
  upToDate: boolean | null
  checkedAt: number
  repoUrl: string
  downloadUrl: string
}
