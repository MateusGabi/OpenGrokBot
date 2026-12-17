import { Fragment, useEffect, useRef, useState } from 'react'
import type { ApprovalRequest, BackgroundTask, Conversation, Message, RestingState, Team, UsageSummary } from '../../../shared/types'
import { dateSeparatorBetween, formatCost, formatDuration, formatTokens, modelLabel } from '../format'
import { conversationAvatars, conversationTitle, personFor, type Person } from '../people'
import { ApprovalCard } from './Approval'
import { Avatar, AvatarCluster } from './Avatar'
import { CopyMessageButton } from './CopyMessageButton'
import type { ReplyTarget } from './Composer'
import { AttachmentList, attachmentFromPath, producedFiles } from './Preview'
import { RichText } from './RichText'
import { TasksPanel } from './Tasks'

interface ChatViewProps {
  team: Team
  conversation: Conversation
  typing: Set<string>
  resting?: RestingState[]
  usage: UsageSummary
  approvals: ApprovalRequest[]
  /** Turns running or just finished, across every conversation (MGM-280). */
  tasks?: BackgroundTask[]
  jumpTo: string | null
  onEditAgent: (id: string) => void
  onReply: (target: ReplyTarget) => void
  /** Opens the conversation an item belongs to, at its answer when there is one. */
  onOpenTask?: (task: BackgroundTask) => void
  profileOpen: boolean
}

interface Group {
  authorId: string
  messages: Message[]
}

function groupMessages(messages: Message[]): Group[] {
  const groups: Group[] = []
  for (const m of messages) {
    const last = groups[groups.length - 1]
    if (last && last.authorId === m.authorId && m.createdAt - (last.messages[last.messages.length - 1]?.createdAt ?? 0) < 5 * 60_000) {
      last.messages.push(m)
    } else {
      groups.push({ authorId: m.authorId, messages: [m] })
    }
  }
  return groups
}

function personOf(team: Team, id: string): Person {
  if (id === 'routine') return { id, label: 'ROUTINE', name: 'Routine', color: '#f59e0b', kind: 'agent' }
  return personFor(team, id)
}

/** The date label a group needs, based on where the previous group left off. */
function separatorBefore(groups: Group[], index: number): string | null {
  const ts = groups[index]?.messages[0]?.createdAt
  if (ts === undefined) return null
  return dateSeparatorBetween(groups[index - 1]?.messages.at(-1)?.createdAt, ts)
}

/**
 * The meta line of a restricted reply (MGM-279): who is answering, and that only the
 * replied author, the direct mentions and the owner read it. Exported for tests.
 */
export function replyVisibilityLabel(team: Team, m: Message): string | null {
  if (!m.visibleTo) return null
  const quote = m.replyTo ? `Respondendo a ${personOf(team, m.replyTo.authorId).name}` : 'Resposta restrita'
  const extras = m.visibleTo.filter((id) => id !== 'user' && id !== m.replyTo?.authorId).map((id) => personOf(team, id).name)
  const readers: string[] = []
  if (m.replyTo && m.replyTo.authorId !== 'user') readers.push('ela')
  readers.push(...extras)
  if (readers.length === 0) return `${quote} · visível só para você`
  return `${quote} · visível para ${readers.join(', ')} e você`
}

/** Native window controls are hidden, so the header draws its own in Electron. */
function WindowControls() {
  const api = window.desktop
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    if (!api) return
    void api.isMaximized().then(setMaximized)
    return api.onMaximizedChange(setMaximized)
  }, [api])
  if (!api) return null
  return (
    <div className="window-controls">
      <button type="button" className="window-control" aria-label="Minimize" title="Minimize" onClick={() => void api.minimize()}>
        <MinimizeIcon />
      </button>
      <button type="button" className="window-control" aria-label={maximized ? 'Restore' : 'Maximize'} title={maximized ? 'Restore' : 'Maximize'} onClick={() => void api.toggleMaximize()}>
        {maximized ? <RestoreIcon /> : <MaximizeIcon />}
      </button>
      <button type="button" className="window-control is-close" aria-label="Close" title="Close" onClick={() => void api.close()}>
        <CloseIcon />
      </button>
    </div>
  )
}

export function ChatView({ team, conversation, typing, resting, usage, approvals, tasks, jumpTo, onEditAgent, onReply, onOpenTask, profileOpen }: ChatViewProps) {
  const scroller = useRef<HTMLDivElement | null>(null)
  const pinned = useRef(true)
  const [showInfo, setShowInfo] = useState(true)
  const runningTasks = tasks ?? []
  const hasTasks = runningTasks.length > 0
  const groups = groupMessages(conversation.messages)
  const typingPeople = [...typing].filter((id) => !conversation.messages.some((m) => m.authorId === id && m.status === 'streaming')).map((id) => personFor(team, id))
  const pendingHere = approvals.filter((a) => a.conversationId === conversation.id)
  const restingHere = resting ?? []

  const lastMessage = conversation.messages[conversation.messages.length - 1]
  const lastKey = `${conversation.id}:${conversation.messages.length}:${lastMessage?.text.length ?? 0}:${typingPeople.length}:${pendingHere.length}:${restingHere.length}`
  // Keep the view pinned to the bottom while streaming, unless the user scrolled up.
  useEffect(() => {
    const el = scroller.current
    if (!el || !pinned.current) return
    el.scrollTop = el.scrollHeight
  }, [lastKey])

  useEffect(() => {
    pinned.current = true
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [conversation.id])

  useEffect(() => {
    if (!jumpTo) return
    const el = document.getElementById(`m-${jumpTo}`)
    if (!el) return
    pinned.current = false
    el.scrollIntoView({ block: 'center' })
    el.classList.add('is-highlight')
    const t = setTimeout(() => el.classList.remove('is-highlight'), 2000)
    return () => clearTimeout(t)
  }, [jumpTo])

  // The tasks panel opens itself the moment a turn starts (MGM-280).
  useEffect(() => {
    if (hasTasks) setShowInfo(true)
  }, [hasTasks])

  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }

  const people = conversationAvatars(conversation).map((id) => personFor(team, id))
  const convUsage = usage.byConversation[conversation.id]
  const panel = showInfo && !profileOpen

  return (
    <section className="chat">
      <header className="chat-header">
        <AvatarCluster people={people} size={30} working={typing} />
        <h1 className="chat-title">{conversationTitle(team, conversation)}</h1>
        {convUsage && (
          <span className="chat-usage" title="Tokens and API-equivalent cost of this conversation">
            {formatTokens(convUsage.inputTokens + convUsage.cacheReadTokens + convUsage.cacheCreationTokens + convUsage.outputTokens)} tok · {formatCost(convUsage.costUsd)}
          </span>
        )}
        <button type="button" className={`icon-button${panel ? ' is-active' : ''}`} onClick={() => setShowInfo((v) => !v)} aria-label={panel ? 'Hide members' : 'Show members'}>
          {panel ? <ChevronsIcon /> : <InfoIcon />}
        </button>
        <WindowControls />
      </header>
      <div className="chat-body">
        <div className="chat-scroll" ref={scroller} onScroll={onScroll}>
          <div className="chat-messages">
            {groups.length === 0 && (
              <div className="chat-empty">
                <AvatarCluster people={people} size={56} />
                <p>{conversation.kind === 'group' ? 'Say something and the right people will jump in.' : `Talk to ${people[0]?.label ?? 'your colleague'} privately.`}</p>
              </div>
            )}
            {groups.map((g, i) => {
              const separator = separatorBefore(groups, i)
              return (
                <Fragment key={g.messages[0]?.id ?? g.authorId}>
                  {separator && <div className="date-separator">{separator}</div>}
                  <MessageGroup team={team} group={g} onReply={onReply} />
                </Fragment>
              )
            })}
            {pendingHere.map((r) => (
              <ApprovalCard key={r.id} team={team} request={r} />
            ))}
            {restingHere.map((r) => {
              const p = personFor(team, r.agentId)
              return (
                <div key={`rest-${r.agentId}`} className="message-group is-agent">
                  <span className="message-label" style={{ color: p.color }}>
                    {p.label}
                  </span>
                  <div className="message-row">
                    <span className="message-avatar">
                      <Avatar person={p} size={28} />
                    </span>
                    <div className="bubble bubble-resting" role="status">
                      <span>Resting — back at {new Date(r.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                      <span className="resting-cycle">
                        {r.cycle}/{r.maxCycles}
                      </span>
                    </div>
                  </div>
                </div>
              )
            })}
            {typingPeople.map((p) => (
              <div key={p.id} className="message-group is-agent">
                <span className="message-label" style={{ color: p.color }}>
                  {p.label}
                </span>
                <div className="message-row">
                  <span className="message-avatar">
                    <Avatar person={p} size={28} working />
                  </span>
                  <div className="bubble bubble-typing" aria-label={`${p.name} is typing`}>
                    <span />
                    <span />
                    <span />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
        {panel && (
          <aside className="info-panel">
            <h2>Members</h2>
            {conversation.memberIds
              .filter((id) => id !== 'user')
              .map((id) => {
                const p = personFor(team, id)
                const a = p.agent
                const busy = typing.has(id)
                const u = usage.byAgent[id]
                return (
                  <button key={id} type="button" className="info-member" onClick={() => onEditAgent(id)} title="Edit profile">
                    <Avatar person={p} size={30} />
                    <span className="info-text">
                      <span className="info-name">{p.label}</span>
                      {a && (
                        <span className="info-meta">
                          {(team.providers[a.provider]?.kind ?? 'claude') === 'claude' ? '' : `${team.providers[a.provider]?.label.split(' ')[0] ?? a.provider} · `}
                          {modelLabel(a.model)} · {a.effort}
                          {a.muted ? ' · muted' : ''}
                          {u ? ` · ${formatTokens(u.inputTokens + u.cacheReadTokens + u.cacheCreationTokens + u.outputTokens)} tok` : ''}
                        </span>
                      )}
                    </span>
                    {busy && <span className="dot" aria-label="typing" />}
                  </button>
                )
              })}
            <TasksPanel team={team} tasks={runningTasks} onOpen={(task) => onOpenTask?.(task)} />
          </aside>
        )}
      </div>
    </section>
  )
}

export function MessageGroup({ team, group, onReply }: { team: Team; group: Group; onReply: (t: ReplyTarget) => void }) {
  const person = personOf(team, group.authorId)
  const mine = person.kind === 'owner'
  const isRoutine = group.authorId === 'routine'
  return (
    <div className={`message-group ${mine ? 'is-mine' : 'is-agent'}${isRoutine ? ' is-routine' : ''}`}>
      {!mine && (
        <span className="message-label" style={{ color: person.color }}>
          {person.label}
        </span>
      )}
      {group.messages.map((m, i) => {
        const last = i === group.messages.length - 1
        const visibility = replyVisibilityLabel(team, m)
        // Employees' shared files come as attachments; older messages fall back to path detection.
        const shared = m.attachments && m.attachments.length > 0 ? m.attachments : !mine && m.status === 'done' ? producedFiles(m.text).map(attachmentFromPath) : []
        return (
          <div key={m.id} id={`m-${m.id}`} className="message-row">
            {!mine && <span className="message-avatar">{last && (isRoutine ? <span className="routine-avatar">⏰</span> : <Avatar person={person} size={28} working={m.status === 'streaming'} />)}</span>}
            <div className="bubble-wrap">
              {m.replyTo && (
                <div className="reply-quote" dir="auto">
                  <strong>{m.replyTo.authorId === 'user' ? team.owner.name : personOf(team, m.replyTo.authorId).name}</strong> {m.replyTo.excerpt}
                </div>
              )}
              <div dir="auto" className={`bubble${m.status === 'streaming' ? ' is-streaming' : ''}${m.status === 'error' ? ' is-error' : ''}`}>
                {m.activity && m.activity.length > 0 && (
                  <div className="activity">
                    {m.activity.slice(-4).map((line, j) => (
                      <div key={j} className="activity-line">
                        <ToolIcon />
                        <span>{line}</span>
                      </div>
                    ))}
                  </div>
                )}
                {m.text.length > 0 ? <RichText text={m.text} team={team} /> : m.status === 'streaming' ? <span className="working">{m.queue ? `waiting for ${m.queue.providerLabel}…` : 'working…'}</span> : null}
              </div>
              {shared.length > 0 && <AttachmentList items={shared} team={team} />}
              <div className="message-meta">
                {visibility && <span className="message-visibility">{visibility}</span>}
                {m.queue && <span className="message-queue">{m.queue.reason}</span>}
                {m.usage && (
                  <span>
                    {modelLabel(m.usage.model)} · {formatTokens(m.usage.inputTokens + m.usage.cacheReadTokens + m.usage.cacheCreationTokens)} in · {formatTokens(m.usage.outputTokens)} out · {formatCost(m.usage.costUsd)} · {formatDuration(m.usage.durationMs)}
                    {m.usage.numTurns > 1 ? ` · ${m.usage.numTurns} steps` : ''}
                  </span>
                )}
                {m.status === 'done' && m.text && (
                  <>
                    <button type="button" className="link" onClick={() => onReply({ messageId: m.id, authorId: m.authorId, excerpt: m.text.replace(/\s+/g, ' ').slice(0, 120) })}>
                      Reply
                    </button>
                    {/* Employees' answers are the ones worth carrying elsewhere; the user's own messages keep Reply only. */}
                    {!mine && <CopyMessageButton text={m.text} />}
                  </>
                )}
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function ChevronsIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 5l5 5-5 5M11 5l5 5-5 5" />
    </svg>
  )
}

function InfoIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      <circle cx="10" cy="10" r="7.5" />
      <path d="M10 9v5M10 6.5v.5" />
    </svg>
  )
}

function ToolIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M4 6l6 4-6 4M11 15h5" />
    </svg>
  )
}

function MinimizeIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
      <path d="M3 8h10" />
    </svg>
  )
}

function MaximizeIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="3" y="3" width="10" height="10" rx="1.5" />
    </svg>
  )
}

function RestoreIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
      <rect x="5.5" y="2.5" width="8" height="8" rx="1.5" />
      <path d="M10.5 13.5h-7a1 1 0 0 1-1-1v-7" />
    </svg>
  )
}

function CloseIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  )
}
