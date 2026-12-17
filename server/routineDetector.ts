import { FREQUENCY_SCHEDULES, type DetectedFrequency } from './cron.js'
import type { Conversation, Message, RoutineOpportunity } from '../shared/types.js'

/** The detector only looks at this many of the owner's most recent messages. */
export const ROUTINE_WINDOW = 40

interface Pattern {
  re: RegExp
  frequency: DetectedFrequency
  label: string
  priority: number
}

/**
 * Local keyword heuristic (MGM-277). No model call: this is a synchronous regex pass.
 * Portuguese is normalized first, so "mês", "mes", "MÊS" and "MES" all match.
 */
const PATTERNS: Pattern[] = [
  // Monday first: "todo dia de segunda" is a weekly Monday routine, not a daily one.
  { re: /\btoda[s]?\s+(?:as\s+)?segunda(?:-feira)?s?\b/, frequency: 'weekly', label: 'toda segunda', priority: 70 },
  { re: /\bsegunda-feira\b/, frequency: 'weekly', label: 'segunda-feira', priority: 70 },
  { re: /\bsegunda\s+que\s+vem\b/, frequency: 'weekly', label: 'segunda que vem', priority: 70 },
  { re: /\b(?:na|de|nesta|esta|proxima|ate)\s+segunda(?:-feira)?\b/, frequency: 'weekly', label: 'segunda', priority: 65 },
  // Bare "segunda" is Monday in a scheduling sentence. Skip the ordinal uses ("segunda opção").
  {
    re: /\bsegunda(?:-feira)?\b(?!\s*(?:opcao|vez|parte|via|pessoa|coisa|etapa|fase|mao|edicao|tentativa|chamada|versao|metade))/,
    frequency: 'weekly',
    label: 'segunda',
    priority: 60,
  },
  { re: /\bmes\s+que\s+vem\b/, frequency: 'monthly', label: 'mês que vem', priority: 50 },
  { re: /\bmensal(?:mente)?\b/, frequency: 'monthly', label: 'mensal', priority: 50 },
  { re: /\b(?:todo|todos)\s+(?:os\s+)?meses?\b/, frequency: 'monthly', label: 'todo mês', priority: 50 },
  { re: /\bsemanal(?:mente)?\b/, frequency: 'weekly', label: 'semanal', priority: 40 },
  { re: /\btoda[s]?\s+(?:as\s+)?semanas?\b/, frequency: 'weekly', label: 'toda semana', priority: 40 },
  { re: /\bpor\s+semana\b/, frequency: 'weekly', label: 'por semana', priority: 40 },
  { re: /\b(?:todo|todos)\s+(?:os\s+|as\s+)?dias?\b/, frequency: 'daily', label: 'todo dia', priority: 30 },
  { re: /\btodo\s+santo\s+dia\b/, frequency: 'daily', label: 'todo dia', priority: 30 },
  { re: /\bdiariamente\b/, frequency: 'daily', label: 'diariamente', priority: 30 },
  { re: /\bdiari[oa]s?\b/, frequency: 'daily', label: 'diário', priority: 30 },
  // "Cada vez que" is event-driven, but webhooks are out of scope for the detector.
  // The spec's ambiguous fallback is a daily routine.
  { re: /\bcada\s+vez\s+que\b/, frequency: 'daily', label: 'cada vez que', priority: 10 },
]

function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
}

/** Stable fingerprint of the task, with the recurrence words removed, for dedupe. */
export function routineSignature(text: string): string {
  const normalized = normalize(text)
  const withoutFrequency = normalized
    .replace(/\btoda[s]?\s+(?:as\s+)?segunda(?:-feira)?s?\b/g, ' ')
    .replace(/\bsegunda\s+que\s+vem\b/g, ' ')
    .replace(/\bsegunda(?:-feira)?\b/g, ' ')
    .replace(/\bmes\s+que\s+vem\b/g, ' ')
    .replace(/\bmensal(?:mente)?\b/g, ' ')
    .replace(/\b(?:todo|todos)\s+(?:os\s+)?meses?\b/g, ' ')
    .replace(/\bsemanal(?:mente)?\b/g, ' ')
    .replace(/\btoda[s]?\s+(?:as\s+)?semanas?\b/g, ' ')
    .replace(/\bpor\s+semana\b/g, ' ')
    .replace(/\b(?:todo|todos)\s+(?:os\s+|as\s+)?dias?\b/g, ' ')
    .replace(/\btodo\s+santo\s+dia\b/g, ' ')
    .replace(/\bdiariamente\b/g, ' ')
    .replace(/\bdiari[oa]s?\b/g, ' ')
    .replace(/\bcada\s+vez\s+que\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return withoutFrequency || normalized.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()
}

function routineName(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length <= 70 ? clean : `${clean.slice(0, 67).trimEnd()}…`
}

/**
 * Detect a recurring request in the owner's latest message without calling a model.
 * Only messages from the owner, inside the last {@link ROUTINE_WINDOW} owner messages,
 * can trigger. The newest keyword wins; an ambiguous one falls back to a daily routine.
 */
export function detectRoutineOpportunity(conversation: Conversation, trigger: Message): RoutineOpportunity | null {
  if (trigger.authorId !== 'user' || trigger.status !== 'done') return null
  const text = trigger.text.trim()
  if (!text) return null

  const recentOwnerMessages = conversation.messages
    .filter((m) => m.authorId === 'user' && m.status === 'done' && m.text.trim().length > 0)
    .slice(-ROUTINE_WINDOW)
  if (!recentOwnerMessages.some((m) => m.id === trigger.id)) return null

  const normalized = normalize(text)
  const matches = PATTERNS.filter((p) => p.re.test(normalized)).sort((a, b) => b.priority - a.priority)
  const best = matches[0]
  if (!best) return null

  const schedule = FREQUENCY_SCHEDULES[best.frequency]
  const inferred = matches.every((m) => m.label === 'cada vez que')
  return {
    name: routineName(text),
    instruction: text,
    cron: schedule.cron,
    frequency: inferred ? `${schedule.label} (inferred)` : schedule.label,
    keywords: [...new Set(matches.map((m) => m.label))],
    signature: routineSignature(text),
    sourceMessageId: trigger.id,
  }
}
