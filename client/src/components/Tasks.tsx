import { useEffect, useState } from 'react'
import type { BackgroundTask, TaskStatus, Team } from '../../../shared/types'
import { formatDuration } from '../format'
import { personFor } from '../people'

/** The status words the panel shows, in the issue's own vocabulary (MGM-280). */
export const STATUS_LABELS: Record<TaskStatus, string> = {
  queued: 'Aguardando',
  running: 'Processando',
  done: 'Concluída',
  error: 'Erro',
}

const ACTIVE: ReadonlySet<TaskStatus> = new Set<TaskStatus>(['queued', 'running'])

export function isActive(task: BackgroundTask): boolean {
  return ACTIVE.has(task.status)
}

/** Active turns first, then finished ones; newest first inside each group. */
export function sortTasks(tasks: BackgroundTask[]): BackgroundTask[] {
  const when = (t: BackgroundTask): number => t.finishedAt ?? t.startedAt
  return [...tasks].sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || when(b) - when(a))
}

/** Time spent so far: the wait included, and frozen once the turn finishes. */
export function taskElapsed(task: BackgroundTask, now: number): number {
  return Math.max(0, (task.finishedAt ?? now) - task.startedAt)
}

/** One line under the title: why it waits, the last step, or a short outcome. */
export function taskDetail(task: BackgroundTask): string {
  if (task.queue) {
    const { providerLabel, active, limit, ahead } = task.queue
    const wait = ahead > 0 ? `${ahead} na fila` : 'aguardando uma vaga'
    return `${providerLabel} · ${active}/${limit} chamadas · ${wait}`
  }
  if (task.detail) return task.detail
  return task.status === 'queued' ? 'Aguardando processamento' : ''
}

/** A clock for the elapsed time, ticking only while something is still running. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return now
}

interface TaskRowProps {
  team: Team
  task: BackgroundTask
  /** The moment elapsed time is measured against. */
  now: number
  onOpen: (task: BackgroundTask) => void
}

/** One item of the panel: title, who is on it, how it is going, and a way into the chat. */
export function TaskRow({ team, task, now, onOpen }: TaskRowProps) {
  const person = personFor(team, task.agentId)
  const detail = taskDetail(task)
  return (
    <li className={`task is-${task.status}`}>
      <span className="task-title" dir="auto">
        {task.title}
      </span>
      <span className="task-meta">
        <span className="task-agent" style={{ color: person.color }}>
          {person.name}
        </span>
        <span className={`task-status is-${task.status}`}>{STATUS_LABELS[task.status]}</span>
        <span className="task-time">{formatDuration(taskElapsed(task, now))}</span>
      </span>
      {detail && (
        <span className="task-detail" dir="auto">
          {detail}
        </span>
      )}
      <button type="button" className="task-open" onClick={() => onOpen(task)}>
        Abrir conversa
      </button>
    </li>
  )
}

interface TasksPanelProps {
  team: Team
  tasks: BackgroundTask[]
  /** Opens the conversation an item belongs to, at its answer when there is one. */
  onOpen: (task: BackgroundTask) => void
}

/**
 * "Tarefas em andamento": a progress view of the turns running right now, plus the ones
 * that just ended. It owns no conversation text beyond a one-line summary, and it
 * renders nothing when there is no task, so the panel leaves with the last turn.
 */
export function TasksPanel({ team, tasks, onOpen }: TasksPanelProps) {
  const active = tasks.some(isActive)
  const now = useNow(active)
  const ordered = sortTasks(tasks)
  if (ordered.length === 0) return null

  return (
    <section className="tasks" aria-labelledby="tasks-heading" lang="pt-BR">
      <h2 id="tasks-heading">Tarefas em andamento</h2>
      <ul className="task-list">
        {ordered.map((task) => (
          <TaskRow key={task.id} team={team} task={task} now={now} onOpen={onOpen} />
        ))}
      </ul>
    </section>
  )
}
