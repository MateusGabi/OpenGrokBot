import type { AccountStatus, AppState, ApprovalRequest, BackgroundTask, Conversation, Message, RestingState, Routine, ServerEvent, Team, UsageSummary } from '../../shared/types'

export interface UiState {
  team: Team | null
  conversations: Conversation[]
  busy: Set<string>
  typing: Map<string, Set<string>>
  connected: boolean
  usage: UsageSummary
  account: AccountStatus
  routines: Routine[]
  approvals: ApprovalRequest[]
  resting: RestingState[]
  tasks: BackgroundTask[]
}

export type Action =
  | { type: 'state'; state: AppState }
  | { type: 'event'; event: ServerEvent }
  | { type: 'connected'; connected: boolean }

const emptyTotals = { messages: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0 }

export const initialState: UiState = {
  team: null,
  conversations: [],
  busy: new Set(),
  typing: new Map(),
  connected: false,
  usage: { byAgent: {}, byConversation: {}, byModel: {}, total: emptyTotals },
  account: { windows: {} },
  routines: [],
  approvals: [],
  resting: [],
  tasks: [],
}

function patchConversation(state: UiState, id: string, fn: (c: Conversation) => Conversation): UiState {
  return { ...state, conversations: state.conversations.map((c) => (c.id === id ? fn(c) : c)) }
}

function upsert(messages: Message[], message: Message): Message[] {
  const i = messages.findIndex((m) => m.id === message.id)
  if (i === -1) return [...messages, message]
  const next = messages.slice()
  next[i] = message
  return next
}

export function reducer(state: UiState, action: Action): UiState {
  switch (action.type) {
    case 'connected':
      return { ...state, connected: action.connected }
    case 'state':
      return {
        ...state,
        team: action.state.team,
        conversations: action.state.conversations,
        busy: new Set(action.state.busy),
        usage: action.state.usage,
        account: action.state.account,
        routines: action.state.routines ?? [],
        approvals: action.state.approvals ?? [],
        resting: action.state.resting ?? [],
        tasks: action.state.tasks ?? [],
      }
    case 'event': {
      const ev = action.event
      switch (ev.type) {
        case 'message:start':
        case 'message:done':
          return patchConversation(state, ev.message.conversationId, (c) => ({ ...c, messages: upsert(c.messages, ev.message) }))
        case 'message:delta':
          return patchConversation(state, ev.conversationId, (c) => ({
            ...c,
            messages: c.messages.map((m) => (m.id === ev.messageId ? { ...m, text: m.text + ev.delta } : m)),
          }))
        case 'message:activity':
          return patchConversation(state, ev.conversationId, (c) => ({
            ...c,
            messages: c.messages.map((m) => (m.id === ev.messageId ? { ...m, activity: [...(m.activity ?? []), ev.line] } : m)),
          }))
        case 'message:queue':
          return patchConversation(state, ev.conversationId, (c) => ({
            ...c,
            messages: c.messages.map((m) => {
              if (m.id !== ev.messageId) return m
              if (ev.queue) return { ...m, queue: ev.queue }
              const { queue: _queue, ...rest } = m
              return rest
            }),
          }))
        case 'message:remove':
          return patchConversation(state, ev.conversationId, (c) => ({ ...c, messages: c.messages.filter((m) => m.id !== ev.messageId) }))
        case 'typing': {
          const typing = new Map(state.typing)
          const set = new Set(typing.get(ev.conversationId) ?? [])
          if (ev.on) set.add(ev.agentId)
          else set.delete(ev.agentId)
          typing.set(ev.conversationId, set)
          return { ...state, typing }
        }
        case 'round': {
          const busy = new Set(state.busy)
          if (ev.running) busy.add(ev.conversationId)
          else busy.delete(ev.conversationId)
          const typing = new Map(state.typing)
          if (!ev.running) typing.set(ev.conversationId, new Set())
          return { ...state, busy, typing }
        }
        case 'usage':
          return { ...state, usage: ev.usage }
        case 'account':
          return { ...state, account: ev.account }
        case 'team':
          return { ...state, team: ev.team, conversations: ev.conversations }
        case 'approval:request':
          return { ...state, approvals: [...state.approvals.filter((a) => a.id !== ev.request.id), ev.request] }
        case 'approval:resolved':
          return { ...state, approvals: state.approvals.filter((a) => a.id !== ev.id) }
        case 'routines':
          return { ...state, routines: ev.routines }
        case 'resting':
          return {
            ...state,
            resting: [...state.resting.filter((r) => !(r.conversationId === ev.resting.conversationId && r.agentId === ev.resting.agentId)), ev.resting],
          }
        case 'resting:end':
          return { ...state, resting: state.resting.filter((r) => !(r.conversationId === ev.conversationId && r.agentId === ev.agentId)) }
        case 'task:update': {
          const known = state.tasks.some((t) => t.id === ev.task.id)
          return { ...state, tasks: known ? state.tasks.map((t) => (t.id === ev.task.id ? ev.task : t)) : [...state.tasks, ev.task] }
        }
        case 'tasks:remove':
          return { ...state, tasks: state.tasks.filter((t) => !ev.ids.includes(t.id)) }
        default:
          return state
      }
    }
    default:
      return state
  }
}
