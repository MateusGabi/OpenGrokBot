import { randomUUID } from 'node:crypto'
import type { Account } from './account.js'
import { providerKeepsSession, runAgentTurn } from './agent.js'
import { reviewByRules, type Approvals } from './approvals.js'
import { emit } from './events.js'
import { collectAttachments } from './files.js'
import { providerGate } from './gate.js'
import type { Memory } from './memory.js'
import { findMentions } from './mentions.js'
import { routeSpeakers, type RouteMode } from './router.js'
import { detectRoutineOpportunity } from './routineDetector.js'
import type { RoutineSuggestionInput } from './routines.js'
import { isTransientTurnError } from './resilience.js'
import type { Store } from './store.js'
import { summarizeUsage } from './usage.js'
import { replyReaders } from '../shared/visibility.js'
import type { Agent, Attachment, BackgroundTask, Conversation, Message, ProviderDef, ProviderQueueState, RestingState, Routine, Team } from '../shared/types.js'

interface RoundState {
  running: boolean
  abort: AbortController | null
  pending: { message: Message; forced?: Agent[]; note?: string }[]
}

interface RestingTurn {
  state: RestingState
  wake: () => void
}

export interface OrchestratorOptions {
  /** Error classifier owned by MGM-257. Defaults to its conservative placeholder. */
  isTransientError?: (error: string) => boolean
  /** Test seam for the provider call. */
  runTurn?: typeof runAgentTurn
  /** Test seam for the break lengths. Defaults to 30 s, 2 min, 5 min. */
  restPausesMs?: readonly number[]
  /** Test seam for how long finished tasks stay in the panel. Defaults to 30 s. */
  taskLingerMs?: number
  /**
   * MGM-277: called once when a local keyword detector finds a recurring request.
   * Returns whether a new pending_review routine was created. Synchronous on purpose:
   * detection adds no model call and no waiting.
   */
  suggestRoutine?: (input: RoutineSuggestionInput) => { routine: Routine; created: boolean }
}

/** MGM-273: one pause for each retry, 30 s → 2 min → 5 min. */
export const REST_PAUSES_MS = [30_000, 120_000, 300_000] as const

/** How long finished tasks stay in the panel after the last active one ends (MGM-280). */
export const TASK_LINGER_MS = 30_000
/** Most tasks the panel holds at once; older finished ones make room for new turns. */
export const MAX_TASKS = 12

const RESTING_LINE = 'ufa, cansei. Descansando um pouco aqui.'
const AUTH_ERROR = /401|403|auth|expired|revoked|not signed in/i
const ANSI_ESCAPE = /\u001b\[[0-9;]*m/g
/** Lines a stack trace adds: "    at foo (file:1:2)", node internals, bare paths. */
const STACK_FRAME = /^\s*at\s|node:internal|\(internal\/|\bhttps?:\/\/\S+:\d+:\d+|^\s*(?:[A-Za-z]:\\|\/)\S*:\d+:\d+\s*$/

/** First non-empty line of a text, whitespace collapsed and capped with an ellipsis. */
export function firstLine(text: string, max: number): string {
  const line =
    text
      .replace(ANSI_ESCAPE, '')
      .split('\n')
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .find((l) => l.length > 0) ?? ''
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

/** A short, stack-trace-free description of a failed turn (MGM-280). */
export function taskError(error: string): string {
  const lines = error
    .replace(ANSI_ESCAPE, '')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 0)
  const line = (lines.find((l) => !STACK_FRAME.test(l)) ?? 'The turn failed.').replace(/^⚠️\s*/, '')
  return line.length > 140 ? `${line.slice(0, 139).trimEnd()}…` : line
}

/**
 * Decide who speaks first for an owner message without the router (DMs, mentions, the
 * non-smart group modes). A reply in a group goes to the author of the replied message
 * plus direct mentions; those are also the only members who read it in full (MGM-279).
 * Returns null when the smart router should decide. Exported for tests.
 */
export function initialQueue(team: Team, conversation: Conversation, userText: string, replyTo?: Message['replyTo']): Agent[] | null {
  const members = team.agents.filter((a) => conversation.memberIds.includes(a.id))
  if (conversation.kind === 'dm') return members
  const mentioned = findMentions(userText, members)
  const replied = replyTo ? members.find((a) => a.id === replyTo.authorId) : undefined
  if (replied) {
    const queue = [replied]
    for (const agent of mentioned) if (agent.id !== replied.id) queue.push(agent)
    return queue
  }
  if (mentioned.length > 0) return mentioned
  const unmuted = members.filter((a) => !a.muted)
  if (team.settings.groupMode === 'mentions-only') return unmuted.slice(0, 1)
  if (team.settings.groupMode === 'everyone') return unmuted
  return null
}

/** Expand /skill-id tokens into the skill's instructions. Exported for tests. */
export function expandSkills(team: Team, text: string): string {
  return text.replace(/(^|\s)\/([a-z0-9_-]+)\b/g, (whole, lead: string, id: string) => {
    const skill = team.skills[id]
    if (!skill) return whole
    return `${lead}[Skill "${skill.name}": ${skill.body.trim()}]`
  })
}

const BUILD_NOTE = 'Dispatcher: the boss asked for something to be made. Build it now with your tools, then reply with the full path and one or two sentences. No plans, no options, no questions.'
const ROUTINE_NOTE = 'This is a scheduled routine, not a live chat. Do the job fully with your tools, then post the result here. If a source is unavailable, say so instead of guessing.'

const FALLBACK_PROVIDER: ProviderDef = { kind: 'claude', label: 'Claude (subscription)' }

export interface PostOptions {
  attachments?: Attachment[]
  replyTo?: Message['replyTo']
  /**
   * The client marks a group reply as restricted (MGM-279). Defaults to true whenever
   * there is a `replyTo`; set false to force an ordinary group message.
   */
  restricted?: boolean
  /** Author id; defaults to the owner. Routines post as 'routine'. */
  authorId?: string
  /** Skip routing and make exactly these employees reply. */
  forced?: Agent[]
  note?: string
}

export class Orchestrator {
  private readonly rounds = new Map<string, RoundState>()
  private readonly rests = new Map<string, RestingTurn>()
  /** Turns this session has run, as the tasks panel sees them (MGM-280). */
  private readonly taskList: BackgroundTask[] = []
  private taskRetireTimer: NodeJS.Timeout | null = null
  private readonly pauses: readonly number[]
  private readonly taskLingerMs: number
  private readonly isTransient: (error: string) => boolean
  private readonly runProvider: typeof runAgentTurn
  private readonly suggestRoutine: OrchestratorOptions['suggestRoutine']

  constructor(
    private readonly getTeam: () => Team,
    private readonly store: Store,
    private readonly account: Account,
    private readonly approvals: Approvals,
    private readonly memory: Memory,
    /** Whether a file path may be shown in the chat (inside the workspace, an employee folder, or uploads). */
    private readonly allowedFile: (p: string) => boolean,
    options: OrchestratorOptions = {},
  ) {
    this.pauses = options.restPausesMs ?? REST_PAUSES_MS
    this.taskLingerMs = options.taskLingerMs ?? TASK_LINGER_MS
    this.isTransient = options.isTransientError ?? isTransientTurnError
    this.runProvider = options.runTurn ?? runAgentTurn
    this.suggestRoutine = options.suggestRoutine
  }

  /** Turns the tasks panel should show right now, in the order they started. */
  taskStates(): BackgroundTask[] {
    return this.taskList.map((t) => ({ ...t, ...(t.queue ? { queue: { ...t.queue } } : {}) }))
  }

  isBusy(conversationId: string): boolean {
    return this.rounds.get(conversationId)?.running ?? false
  }

  /** Employees currently waiting out a transient provider failure. */
  restingStates(): RestingState[] {
    return [...this.rests.values()].map((r) => r.state)
  }

  busyIds(): string[] {
    return [...this.rounds.entries()].filter(([, s]) => s.running).map(([id]) => id)
  }

  /** Post a message and start (or queue) a round of replies. */
  post(conversationId: string, text: string, opts: PostOptions = {}): Message {
    const conversation = this.store.get(conversationId)
    if (!conversation) throw new Error(`unknown conversation ${conversationId}`)
    // The owner's new message has priority: drop any scheduled retry right away.
    if ((opts.authorId ?? 'user') === 'user') this.cancelRest(conversationId)
    const expanded = expandSkills(this.getTeam(), text)
    const restricted = opts.replyTo !== undefined && opts.restricted !== false
    // Mentions in the draft decide the audience; expanding a skill must not add readers.
    const visibleTo = restricted && opts.replyTo ? replyReaders(this.getTeam(), conversation, opts.replyTo, text) : undefined
    const message: Message = {
      id: randomUUID(),
      conversationId,
      authorId: opts.authorId ?? 'user',
      text: expanded,
      createdAt: Date.now(),
      status: 'done',
      ...(opts.attachments?.length ? { attachments: opts.attachments } : {}),
      ...(opts.replyTo ? { replyTo: opts.replyTo } : {}),
      ...(visibleTo ? { visibleTo } : {}),
    }
    this.store.addMessage(conversationId, message)
    emit({ type: 'message:done', message })

    const state = this.state(conversationId)
    const job = { message, ...(opts.forced ? { forced: opts.forced } : {}), ...(opts.note ? { note: opts.note } : {}) }
    if (state.running) {
      // The newer message wins: whatever is still waiting for a provider slot for the
      // old round is dropped before it can run. The call already in flight finishes.
      providerGate.cancelConversation(conversationId, 'A newer owner message arrived before this turn could start.')
      state.pending.push(job)
    } else void this.runRound(conversationId, job)
    return message
  }

  /** Run a routine: post its instruction as a routine message and make its owner reply. */
  async runRoutine(routine: Routine): Promise<{ messageId?: string }> {
    const team = this.getTeam()
    const agent = team.agents.find((a) => a.id === routine.agentId)
    if (!agent) throw new Error(`employee ${routine.agentId} no longer exists`)
    const conversation = this.store.get(routine.conversationId)
    if (!conversation) throw new Error(`conversation ${routine.conversationId} no longer exists`)
    if (!conversation.memberIds.includes(agent.id)) throw new Error(`${agent.name} is not in that conversation`)
    const before = conversation.messages.length
    const trigger = this.post(routine.conversationId, `⏰ ${routine.name}\n${routine.instruction}`, { authorId: 'routine', forced: [agent], note: ROUTINE_NOTE })
    await this.waitForIdle(routine.conversationId)
    // The last bubble is the real outcome; earlier ones may be rest announcements.
    const reply = this.store
      .get(routine.conversationId)
      ?.messages.slice(before + 1)
      .filter((m) => m.authorId === agent.id && !m.resting)
      .at(-1)
    if (!reply) return {}
    if (reply.status === 'error') throw new Error(reply.text.replace(/^⚠️\s*/, ''))
    void trigger
    return { messageId: reply.id }
  }

  stop(conversationId: string): void {
    this.cancelRest(conversationId)
    const state = this.rounds.get(conversationId)
    if (!state) return
    state.pending = []
    // Queued turns never reach the provider; the AbortSignal stops the one already running.
    providerGate.cancelConversation(conversationId, 'The owner stopped this round.')
    state.abort?.abort()
  }

  /** Runs a minimal Claude turn just to refresh the account's rate-limit picture. */
  async probeAccount(): Promise<void> {
    const team = this.getTeam()
    const base = team.agents[0]
    const probe: Agent = {
      ...(base ?? { id: 'x', name: 'X', role: 'X', color: '#fff', shape: 'blob', permissionMode: 'dontAsk', effort: 'low', personality: '', tools: [], mcpServers: [], inheritClaudeSettings: false, autoApproveTools: false, muted: false, model: '', provider: 'claude', approvals: 'auto' }),
      id: 'probe',
      name: 'PROBE',
      provider: 'claude',
      model: 'claude-haiku-4-5',
      effort: 'low',
      tools: [],
      mcpServers: [],
      inheritClaudeSettings: false,
      autoApproveTools: false,
      approvals: 'auto',
      personality: 'Reply with the single word OK.',
    }
    const conversation: Conversation = {
      id: 'probe',
      kind: 'dm',
      name: 'probe',
      memberIds: ['user', 'probe'],
      messages: [{ id: 'p', conversationId: 'probe', authorId: 'user', text: 'ping', createdAt: Date.now(), status: 'done' }],
      sessions: {},
    }
    await runAgentTurn({
      team: { ...team, agents: [probe] },
      conversation,
      agent: probe,
      provider: team.providers.claude ?? FALLBACK_PROVIDER,
      sessionId: undefined,
      signal: new AbortController().signal,
      handlers: {
        onDelta: () => {},
        onActivity: () => {},
        onSession: () => {},
        onInit: (src, ver) => this.account.noteInit(src, ver),
        onRateLimit: (info) => this.account.noteRateLimit(info),
      },
    })
    emit({ type: 'account', account: this.account.get() })
  }

  private waitForIdle(conversationId: string): Promise<void> {
    return new Promise((resolve) => {
      const check = (): void => {
        const s = this.rounds.get(conversationId)
        if (!s || (!s.running && s.pending.length === 0)) resolve()
        else setTimeout(check, 500)
      }
      check()
    })
  }

  private state(conversationId: string): RoundState {
    let s = this.rounds.get(conversationId)
    if (!s) {
      s = { running: false, abort: null, pending: [] }
      this.rounds.set(conversationId, s)
    }
    return s
  }

  private async runRound(conversationId: string, job: RoundState['pending'][number]): Promise<void> {
    const state = this.state(conversationId)
    state.running = true
    state.abort = new AbortController()
    emit({ type: 'round', conversationId, running: true })
    const startIndex = this.store.get(conversationId)?.messages.length ?? 0
    const spoke = new Set<string>()
    try {
      await this.speakers(conversationId, job, state.abort.signal, spoke)
    } finally {
      state.running = false
      state.abort = null
      emit({ type: 'round', conversationId, running: false })
      this.remember(conversationId, startIndex - 1, spoke)
      const next = state.pending.shift()
      if (next) void this.runRound(conversationId, next)
    }
  }

  /** Background memory update for everyone who spoke this round. */
  private remember(conversationId: string, fromIndex: number, spoke: Set<string>): void {
    const team = this.getTeam()
    const conversation = this.store.get(conversationId)
    if (!conversation || spoke.size === 0) return
    const recent = conversation.messages.slice(Math.max(0, fromIndex))
    for (const id of spoke) {
      const agent = team.agents.find((a) => a.id === id)
      if (agent) void this.memory.update(team, agent, recent)
    }
  }

  private async speakers(conversationId: string, job: RoundState['pending'][number], signal: AbortSignal, spoke: Set<string>): Promise<void> {
    const conversation = this.store.get(conversationId)
    if (!conversation) return
    const team = this.getTeam()
    const members = team.agents.filter((a) => conversation.memberIds.includes(a.id))
    let queue = job.forced ?? initialQueue(team, conversation, job.message.text, job.message.replyTo)
    let mode: RouteMode = 'discuss'
    if (queue === null) {
      const route = await routeSpeakers(team, conversation, job.message.text, signal)
      queue = route.speakers
      mode = route.mode
      console.log(`[router] ${conversation.id}: ${route.speakers.map((a) => a.name).join(', ') || 'nobody'} (${route.mode}) — ${route.why}`)
    }
    const turns = new Map<string, number>()
    let count = 0
    let first = true

    while (queue.length > 0 && count < team.settings.maxMessagesPerRound && !signal.aborted) {
      const agent = queue.shift()
      if (!agent) break
      // A newer owner message arrived mid-round: let the next round handle it with fresh context.
      if (this.state(conversationId).pending.length > 0) break
      count++
      turns.set(agent.id, (turns.get(agent.id) ?? 0) + 1)
      const buildNote = first && mode === 'build' && agent.tools.some((t) => ['Edit', 'Write'].includes(t)) ? BUILD_NOTE : undefined
      const baseNote = first ? (job.note ?? buildNote) : undefined
      const routineNote = first ? this.routineNote(conversation, job.message, agent) : undefined
      const note = first ? [baseNote, routineNote].filter((n): n is string => Boolean(n)).join('\n\n') || undefined : undefined
      first = false
      const task = this.startTask(conversationId, agent, job.message.text)
      let reply = ''
      try {
        reply = await this.turn(conversationId, agent, signal, note, task)
      } catch (err) {
        this.updateTask(task, { status: 'error', finishedAt: Date.now(), detail: taskError(err instanceof Error ? err.message : String(err)), queue: null })
        this.scheduleTaskRetire()
        throw err
      }
      if (reply) spoke.add(agent.id)
      if (!reply) continue
      for (const m of findMentions(reply, members, agent.id)) {
        const taken = turns.get(m.id) ?? 0
        if (taken >= team.settings.maxTurnsPerAgentPerRound) continue
        if (queue.some((q) => q.id === m.id)) continue
        queue.push(m)
      }
    }
  }

  /**
   * MGM-277: local keyword detection. Creates at most one pending_review routine for
   * this request and only returns a note when a new routine was actually created, so a
   * later turn neither duplicates it nor reminds the owner about it.
   */
  private routineNote(conversation: Conversation, message: Message, agent: Agent | undefined): string | undefined {
    if (!agent || !this.suggestRoutine || message.authorId !== 'user') return undefined
    const opportunity = detectRoutineOpportunity(conversation, message)
    if (!opportunity) return undefined
    const result = this.suggestRoutine({
      conversationId: conversation.id,
      agentId: agent.id,
      name: opportunity.name,
      instruction: opportunity.instruction,
      cron: opportunity.cron,
      frequency: opportunity.frequency,
      sourceMessageId: opportunity.sourceMessageId,
      sourceSignature: opportunity.signature,
    })
    if (!result.created) return undefined
    return `Detector: this request repeats (${opportunity.frequency}). A routine draft "${result.routine.name}" was created for ${agent.name} and is waiting for the owner's approval in Routines. Mention it in one short sentence, do not run it, and do not ask for confirmation.`
  }

  /** Runs one agent turn, streaming into a message. Returns the final text ('' if skipped/error). */
  private async turn(conversationId: string, agent: Agent, signal: AbortSignal, note: string | undefined, task: BackgroundTask, restCycle = 0): Promise<string> {
    const conversation = this.store.get(conversationId)
    if (!conversation) {
      this.removeTask(task.id)
      return ''
    }
    const team = this.getTeam()
    const provider = team.providers[agent.provider] ?? FALLBACK_PROVIDER
    const message: Message = {
      id: randomUUID(),
      conversationId,
      authorId: agent.id,
      text: '',
      createdAt: Date.now(),
      status: 'streaming',
      activity: [],
    }
    emit({ type: 'typing', conversationId, agentId: agent.id, on: true })
    let started = false
    const start = (): void => {
      if (started) return
      started = true
      this.store.addMessage(conversationId, message)
      emit({ type: 'message:start', message })
    }

    /** Keep the bubble's meta line and the panel's task in sync with the provider queue. */
    const setQueue = (queue: ProviderQueueState | null): void => {
      this.updateTask(task, queue ? { status: 'queued', queue } : { status: task.status === 'queued' ? 'running' : task.status, queue: null })
      if (queue) {
        message.queue = queue
        start()
        this.store.updateMessage(conversationId, message.id, { queue })
        emit({ type: 'message:queue', conversationId, messageId: message.id, queue })
        return
      }
      if (!message.queue) return
      delete message.queue
      if (!started) return
      this.store.updateMessage(conversationId, message.id, { queue: undefined })
      emit({ type: 'message:queue', conversationId, messageId: message.id, queue: null })
    }

    // Sessions are per provider kind: switching an employee to another provider starts fresh.
    const sessionKey = `${agent.id}@${provider.kind}`
    const sessionId = providerKeepsSession(provider.kind) ? conversation.sessions[sessionKey] : undefined
    const notes = this.memory.read(agent.id)

    const result = await this.runProvider({
      team,
      conversation,
      agent,
      provider,
      sessionId,
      signal,
      notes,
      ...(note ? { note } : {}),
      shouldRun: () => this.state(conversationId).pending.length === 0,
      handlers: {
        onQueue: setQueue,
        onDelta: (delta) => {
          start()
          if (task.status === 'queued') this.updateTask(task, { status: 'running', queue: null, detail: '' })
          message.text += delta
          emit({ type: 'message:delta', conversationId, messageId: message.id, delta })
        },
        onActivity: (line) => {
          start()
          this.updateTask(task, { status: 'running', queue: null, detail: firstLine(line, 120) })
          message.activity?.push(line)
          emit({ type: 'message:activity', conversationId, messageId: message.id, line })
        },
        onSession: (id) => {
          this.store.setSession(conversationId, sessionKey, id)
        },
        onInit: (src, ver) => {
          if (this.account.noteInit(src, ver)) emit({ type: 'account', account: this.account.get() })
        },
        onRateLimit: (info) => {
          this.account.noteRateLimit(info)
          emit({ type: 'account', account: this.account.get() })
        },
        onToolPermission: async (tool, input) => {
          const verdict = reviewByRules(this.getTeam(), tool, input)
          if (verdict === 'allow') return true
          start()
          const line = `Waiting for your approval: ${tool}`
          message.activity?.push(line)
          emit({ type: 'message:activity', conversationId, messageId: message.id, line })
          return this.approvals.ask(conversationId, agent.id, tool, input, signal)
        },
      },
    })
    emit({ type: 'typing', conversationId, agentId: agent.id, on: false })

    if (result.error && AUTH_ERROR.test(result.error)) {
      // Authentication failures invalidate both resumed and freshly created CLI sessions.
      this.store.clearSession(conversationId, sessionKey)
    }

    if (result.error && /session|resume|not found|No conversation found|thread/i.test(result.error) && sessionId) {
      // The stored session is gone (e.g. transcript deleted). Forget it and retry once fresh.
      this.store.clearSession(conversationId, sessionKey)
      if (!started) return this.turn(conversationId, agent, signal, note, task, restCycle)
    }

    const usagePatch = result.usage ? { usage: result.usage } : {}

    // The queue line describes the wait for a provider slot, not this outcome, so it
    // never survives into the resting (MGM-273) or error bubble.
    if (result.error) setQueue(null)

    // A transient failure before any tool ran is safe to retry: show the rest state,
    // then come back to the same turn with the same session. After the last pause the
    // error falls through to the normal red bubble.
    if (result.error && this.canRest(conversationId, agent, message, result.error, signal, restCycle)) {
      const cycle = restCycle + 1
      const pause = this.pauses[restCycle] ?? 0
      const resting: RestingState = { conversationId, agentId: agent.id, until: Date.now() + pause, cycle, maxCycles: this.pauses.length }
      this.updateTask(task, { status: 'queued', queue: null, detail: `Descansando antes de tentar de novo (${cycle}/${this.pauses.length})` })
      start()
      const done = this.store.updateMessage(conversationId, message.id, { text: RESTING_LINE, status: 'done', resting: true, ...usagePatch }) ?? { ...message, text: RESTING_LINE, status: 'done' as const }
      emit({ type: 'message:done', message: done })
      this.emitUsage()
      const woke = await this.rest(resting, pause, signal)
      if (!woke) {
        this.removeTask(task.id)
        return ''
      }
      // The employee may have been removed from the chat while resting.
      if (!this.store.get(conversationId)?.memberIds.includes(agent.id)) {
        this.removeTask(task.id)
        return ''
      }
      return this.turn(conversationId, agent, signal, note, task, cycle)
    }

    if (result.error) {
      start()
      const text = message.text.trim().length > 0 ? message.text : `⚠️ ${result.error}`
      const done = this.store.updateMessage(conversationId, message.id, { text, status: 'error', ...usagePatch }) ?? { ...message, text, status: 'error' as const }
      this.updateTask(task, { status: 'error', finishedAt: Date.now(), detail: taskError(result.error), queue: null })
      this.scheduleTaskRetire()
      emit({ type: 'message:done', message: done })
      this.emitUsage()
      return ''
    }

    if (result.text.length === 0) {
      // The agent chose to skip. Keep the cost on the books but drop the bubble.
      this.removeTask(task.id)
      if (started) {
        this.store.removeMessage(conversationId, message.id)
        emit({ type: 'message:remove', conversationId, messageId: message.id })
      }
      if (result.usage) this.store.recordSilentUsage(conversationId, agent.id, result.usage)
      this.emitUsage()
      return ''
    }

    start()
    const attachments = collectAttachments(result.text, message.activity ?? [], this.allowedFile)
    const done = this.store.updateMessage(conversationId, message.id, { text: result.text, status: 'done', ...usagePatch, ...(attachments.length ? { attachments } : {}) }) ?? { ...message, text: result.text, status: 'done' as const }
    this.updateTask(task, { status: 'done', finishedAt: Date.now(), detail: firstLine(result.text, 140), messageId: message.id, queue: null })
    this.scheduleTaskRetire()
    emit({ type: 'message:done', message: done })
    this.emitUsage()
    return result.text
  }

  private canRest(conversationId: string, agent: Agent, message: Message, error: string, signal: AbortSignal, restCycle: number): boolean {
    if (restCycle >= this.pauses.length) return false
    if (signal.aborted) return false
    if (/^stopped\.?$/i.test(error)) return false
    if (!this.isTransient(error)) return false
    // Auth failures keep today's behavior: no rest, no retry.
    if (AUTH_ERROR.test(error)) return false
    // No idempotence in our code: never replay a turn that already ran a tool.
    if ((message.activity?.length ?? 0) > 0) return false
    const conversation = this.store.get(conversationId)
    if (!conversation || !conversation.memberIds.includes(agent.id)) return false
    // A newer owner message is already queued; it goes first.
    if (this.state(conversationId).pending.length > 0) return false
    return true
  }

  /** Wait out one pause. Returns false when a stop, the owner, or a new message wakes it early. */
  private rest(state: RestingState, pause: number, signal: AbortSignal): Promise<boolean> {
    return new Promise((resolve) => {
      const key = `${state.conversationId}:${state.agentId}`
      let settled = false
      let timer: NodeJS.Timeout | undefined
      let onAbort = (): void => {}
      const finish = (woke: boolean): void => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        this.rests.delete(key)
        emit({ type: 'resting:end', conversationId: state.conversationId, agentId: state.agentId })
        resolve(woke)
      }
      onAbort = () => finish(false)
      timer = setTimeout(() => finish(true), pause)
      signal.addEventListener('abort', onAbort, { once: true })
      this.rests.set(key, { state, wake: () => finish(false) })
      emit({ type: 'resting', resting: state })
    })
  }

  /** Drop every scheduled retry in a conversation (owner message or stop). */
  private cancelRest(conversationId: string): void {
    for (const turn of [...this.rests.values()]) {
      if (turn.state.conversationId === conversationId) turn.wake()
    }
  }

  // ---- tasks panel (MGM-280) ----

  /** A turn is about to start: the panel gets an item before the provider is called. */
  private startTask(conversationId: string, agent: Agent, request: string): BackgroundTask {
    this.cancelTaskRetire()
    const task: BackgroundTask = {
      id: randomUUID(),
      conversationId,
      agentId: agent.id,
      title: firstLine(request, 80) || `${agent.name} is working`,
      status: 'queued',
      startedAt: Date.now(),
      detail: '',
    }
    this.taskList.push(task)
    this.trimTasks()
    this.emitTask(task)
    return task
  }

  /** Patch a live task and tell every open client. `queue: null` clears a stale wait. */
  private updateTask(task: BackgroundTask, patch: Partial<Omit<BackgroundTask, 'queue'>> & { queue?: ProviderQueueState | null }): void {
    const { queue, ...rest } = patch
    Object.assign(task, rest)
    if (queue === null) delete task.queue
    else if (queue) task.queue = queue
    this.emitTask(task)
  }

  private emitTask(task: BackgroundTask): void {
    emit({ type: 'task:update', task: { ...task, ...(task.queue ? { queue: { ...task.queue } } : {}) } })
  }

  /** A turn that never produced a visible answer leaves no item behind. */
  private removeTask(id: string): void {
    const index = this.taskList.findIndex((t) => t.id === id)
    if (index === -1) return
    this.taskList.splice(index, 1)
    emit({ type: 'tasks:remove', ids: [id] })
    this.scheduleTaskRetire()
  }

  /** Keep the panel short: the oldest finished tasks make room for new turns. */
  private trimTasks(): void {
    const dropped: string[] = []
    while (this.taskList.length > MAX_TASKS) {
      const index = this.taskList.findIndex((t) => t.status === 'done' || t.status === 'error')
      if (index === -1) break
      dropped.push(...this.taskList.splice(index, 1).map((t) => t.id))
    }
    if (dropped.length > 0) emit({ type: 'tasks:remove', ids: dropped })
  }

  /**
   * The panel is transient: once every turn has finished, the completed items linger
   * only long enough to be read, then disappear and take the panel with them.
   */
  private scheduleTaskRetire(): void {
    if (this.taskList.length === 0 || this.taskList.some((t) => t.status === 'queued' || t.status === 'running')) {
      this.cancelTaskRetire()
      return
    }
    if (this.taskRetireTimer) return
    this.taskRetireTimer = setTimeout(() => {
      this.taskRetireTimer = null
      const ids = this.taskList.map((t) => t.id)
      this.taskList.length = 0
      if (ids.length > 0) emit({ type: 'tasks:remove', ids })
    }, this.taskLingerMs)
    this.taskRetireTimer.unref?.()
  }

  private cancelTaskRetire(): void {
    if (!this.taskRetireTimer) return
    clearTimeout(this.taskRetireTimer)
    this.taskRetireTimer = null
  }

  private emitUsage(): void {
    emit({ type: 'usage', usage: summarizeUsage(this.store.list()) })
  }
}
