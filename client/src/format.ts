export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 10_000) return `${Math.round(n / 1000)}k`
  if (n >= 1_000) return `${(n / 1000).toFixed(1)}k`
  return String(n)
}

export function formatCost(usd: number): string {
  if (usd === 0) return '$0'
  if (usd < 0.01) return `$${usd.toFixed(4)}`
  return `$${usd.toFixed(2)}`
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`
}

export function formatRelative(ts: number): string {
  const diff = ts - Date.now()
  const abs = Math.abs(diff)
  const unit = abs < 3_600_000 ? ['minute', 60_000] as const : abs < 86_400_000 ? ['hour', 3_600_000] as const : ['day', 86_400_000] as const
  const n = Math.round(abs / unit[1])
  const word = `${n} ${unit[0]}${n === 1 ? '' : 's'}`
  return diff > 0 ? `in ${word}` : `${word} ago`
}

const HOUR_MS = 3_600_000
const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

/** Local midnight of `ts`, so day turns survive daylight-saving changes. */
function startOfDay(ts: number): number {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function clock(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** A chat day label: "Hoje 09:05", "Ontem 23:45" or "Ter 16/12 18:00". */
export function formatDateSeparator(ts: number): string {
  const day = startOfDay(ts)
  const today = startOfDay(Date.now())
  if (day === today) return `Hoje ${clock(ts)}`
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  if (day === yesterday.getTime()) return `Ontem ${clock(ts)}`
  const d = new Date(ts)
  return `${WEEKDAYS[d.getDay()] ?? ''} ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${clock(ts)}`
}

/** The separator a group starting at `ts` needs after `previousTs`, or null while they share a block. */
export function dateSeparatorBetween(previousTs: number | undefined, ts: number): string | null {
  if (previousTs === undefined) return formatDateSeparator(ts)
  const dayTurned = startOfDay(previousTs) !== startOfDay(ts)
  return dayTurned || ts - previousTs > HOUR_MS ? formatDateSeparator(ts) : null
}

export function modelLabel(id: string): string {
  if (!id.startsWith('claude-')) return id
  return id
    .replace(/^claude-/, '')
    .replace(/-(\d)-(\d)$/, ' $1.$2')
    .replace(/-(\d)$/, ' $1')
    .replace(/^(\w)/, (c) => c.toUpperCase())
}
