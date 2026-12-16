/** Per-viewer read markers, kept in localStorage (a convenience, not shared state). */

const KEY = 'ogb.lastRead'

/** When this app opened: the read baseline of any chat that loads without a marker. */
const openedAt = Date.now()

function load(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, number>
  } catch {
    return {}
  }
}

function save(map: Record<string, number>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(map))
  } catch {
    // storage may be unavailable
  }
}

/**
 * How far the viewer has read a chat. A chat without a marker carries no information, so it counts as read
 * up to the moment the app opened: only what arrives after that counts as unread (MGM-268). A marker of 0
 * is set on purpose by markUnread, and keeps the whole history unread.
 */
export function lastRead(conversationId: string): number {
  const map = load()
  const stored = map[conversationId]
  if (stored !== undefined) return stored
  // Saved like any other marker, so the baseline stays the first load of this origin on later visits.
  map[conversationId] = openedAt
  save(map)
  return openedAt
}

export function markRead(conversationId: string, at = Date.now()): void {
  const map = load()
  map[conversationId] = at
  save(map)
}

export function markUnread(conversationId: string): void {
  const map = load()
  map[conversationId] = 0
  save(map)
}
