import { useEffect, useRef } from 'react'
import type { AvatarEyes, AvatarShape } from '../../../shared/types'
import { registerEyes } from '../eyeTracking'
import type { Person } from '../people'

interface AvatarProps {
  person: Person
  size?: number
  /** The employee is executing: a dot in their color with ripples expanding around it. */
  working?: boolean
  /** Inside a cluster slot: one ripple instead of three keeps overlapping avatars calm. */
  cluster?: boolean
  /** Seconds before the ripple loop starts, so two working slots do not pulse in lockstep. */
  waveDelay?: number
}

const SHAPES: Record<AvatarShape, string> = {
  blob: 'M5 21C4 12 11 5 20 5s16 6 15 15c-1 8-6 15-15 15S6 30 5 21z',
  round: 'M20 4a16 16 0 1 1 0 32 16 16 0 0 1 0-32z',
  triangle: 'M18 5c1.2-1.5 2.8-1.5 4 0l13 24c1 2-.2 4.5-2.5 4.5h-25C5.2 33.5 4 31 5 29z',
  hex: 'M17.5 4.5c1.5-.9 3.5-.9 5 0l9.5 5.5c1.5.9 2.5 2.6 2.5 4.3v11.4c0 1.7-1 3.4-2.5 4.3L22.5 35.5c-1.5.9-3.5.9-5 0L8 30c-1.5-.9-2.5-2.6-2.5-4.3V14.3c0-1.7 1-3.4 2.5-4.3z',
  drop: 'M20 3c6 8 14 14 14 22a14 14 0 0 1-28 0C6 17 14 11 20 3z',
  pebble: 'M20 4c8-1 15 5 15.5 13.5C36 26 30 35 21 36c-9 1-16-6-16.5-14C4 14 11 5 20 4z',
  squircle: 'M14 5h12c5 0 9 4 9 9v12c0 5-4 9-9 9H14c-5 0-9-4-9-9V14C5 9 9 5 14 5z',
  egg: 'M20 4c7 0 13 7 13 16 0 9-6 16-13 16S7 29 7 20C7 11 13 4 20 4z',
  capsule: 'M13 8h14c5 0 9 3.6 9 8.5v7c0 5-4 8.5-9 8.5H13c-5 0-9-3.5-9-8.5v-7C4 11.6 8 8 13 8z',
  cloud: 'M14 10a7.5 7.5 0 0 1 12.6-3.4A6.8 6.8 0 0 1 34 13.6 6.4 6.4 0 0 1 30.5 25a7 7 0 0 1-2.5 5.6A7.4 7.4 0 0 1 14 31a7 7 0 0 1-6-6.8A7.2 7.2 0 0 1 14 10z',
  barrel: 'M12 5c5-1.5 11-1.5 16 0 2 .6 3 2.4 3 4.5v21c0 2-1 3.8-3 4.5-5 1.5-11 1.5-16 0-2-.7-3-2.5-3-4.5v-21c0-2.1 1-3.9 3-4.5z',
  bean: 'M34.835 14.006A16 12 -22 0 1 5.165 25.994A16 12 -22 0 1 34.835 14.006z',
  gumdrop: 'M8 26c0-9 5-18 12-18s12 9 12 18c0 5-5 8-12 8s-12-3-12-8z',
}

interface EyeLayout {
  leftX: number
  leftY: number
  rightX: number
  rightY: number
  rx: number
  ry: number
  /** Body-specific tilt for the eyes (cloud and bean sit off-axis). */
  rotation?: number
}

/** Eye centers match the approved MGM-285 drawings; the five old shapes keep their current face. */
const EYE_LAYOUT: Record<AvatarShape, EyeLayout> = {
  blob: { leftX: 14.5, leftY: 19.5, rightX: 25.5, rightY: 19.5, rx: 2.3, ry: 2.6 },
  round: { leftX: 14.5, leftY: 19.5, rightX: 25.5, rightY: 19.5, rx: 2.3, ry: 2.6 },
  triangle: { leftX: 14.5, leftY: 23, rightX: 25.5, rightY: 23, rx: 2.3, ry: 2.6 },
  hex: { leftX: 14.5, leftY: 19.5, rightX: 25.5, rightY: 19.5, rx: 2.3, ry: 2.6 },
  drop: { leftX: 14.5, leftY: 23, rightX: 25.5, rightY: 23, rx: 2.3, ry: 2.6 },
  pebble: { leftX: 15, leftY: 20, rightX: 25, rightY: 20, rx: 2.1, ry: 2.9 },
  squircle: { leftX: 15, leftY: 20, rightX: 25, rightY: 20, rx: 2.1, ry: 2.9 },
  egg: { leftX: 15, leftY: 21, rightX: 25, rightY: 21, rx: 2.1, ry: 2.9 },
  capsule: { leftX: 14, leftY: 20, rightX: 26, rightY: 20, rx: 2.1, ry: 2.9 },
  cloud: { leftX: 16, leftY: 19, rightX: 25, rightY: 20, rx: 2, ry: 2.7, rotation: 14 },
  barrel: { leftX: 15, leftY: 20, rightX: 25, rightY: 20, rx: 2.1, ry: 2.9 },
  bean: { leftX: 15, leftY: 19, rightX: 25, rightY: 21, rx: 2, ry: 2.8, rotation: -22 },
  gumdrop: { leftX: 15, leftY: 21, rightX: 25, rightY: 21, rx: 2.1, ry: 2.9 },
}

/** The first five shapes predate MGM-285 and keep their brow and mouth. */
const LEGACY_FACE = new Set<AvatarShape>(['blob', 'round', 'triangle', 'hex', 'drop'])

/** Negative delays start every employee mid-cycle, so the team never blinks or looks in unison. */
function idleDelays(id: string): { head: number; blink: number } {
  let hash = 0
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0
  return { head: -(hash % 5200), blink: -((hash * 7) % 4600) }
}

function eyeNode(shape: AvatarShape, side: 'left' | 'right', eyes: AvatarEyes, blinkDelay: number) {
  const layout = EYE_LAYOUT[shape]
  const x = side === 'left' ? layout.leftX : layout.rightX
  const y = side === 'left' ? layout.leftY : layout.rightY

  if (eyes === 'happy' || eyes === 'shut') {
    const startX = side === 'left' ? layout.leftX - 2 : layout.rightX - 2.5
    const arcY = eyes === 'happy' ? y + 1 : y - 0.5
    const d = eyes === 'happy' ? `M${startX} ${arcY}q2-3 4.5 0` : `M${startX} ${arcY}q2 3 4.5 0`
    const arc = <path d={d} stroke="#141414" strokeWidth="2.2" strokeLinecap="round" fill="none" />
    if (layout.rotation === undefined) return arc
    return (
      <g transform={`rotate(${layout.rotation} ${startX + 2.25} ${arcY})`}>{arc}</g>
    )
  }

  const rotation = (layout.rotation ?? 0) + (eyes === 'tilted' ? 16 : 0)
  const dot = (
    <ellipse
      cx={x}
      cy={y}
      rx={layout.rx}
      ry={layout.ry}
      fill="#141414"
      style={{ animationDelay: `${blinkDelay + (side === 'right' ? 20 : 0)}ms` }}
    />
  )
  if (rotation === 0) return dot
  return <g transform={`rotate(${rotation} ${x} ${y})`}>{dot}</g>
}

/** A friendly face in the employee's color and shape; while working, a dot and lake ripples in the same box. */
export function Avatar({ person, size = 36, working = false, cluster = false, waveDelay = 0 }: AvatarProps) {
  const eyesRef = useRef<SVGGElement>(null)
  // The face is unmounted while working, so re-register when it comes back.
  useEffect(() => registerEyes(eyesRef.current), [working])
  if (working && person.kind !== 'owner') {
    const delays = cluster ? [waveDelay] : [0, 0.53, 1.06].map((d) => d + waveDelay)
    return (
      <span
        className={`avatar avatar-working${cluster ? ' is-cluster' : ''}`}
        style={{ width: size, height: size, color: person.color }}
        role="img"
        aria-label={`${person.name} — trabalhando`}
      >
        {delays.map((delay, i) => (
          <span key={i} className="wave" aria-hidden="true" style={{ animationDelay: `${delay}s` }} />
        ))}
        <span className="work-dot" aria-hidden="true" />
      </span>
    )
  }
  if (person.kind === 'owner') {
    const initial = person.name.trim().charAt(0).toUpperCase() || '•'
    return (
      <span className="avatar avatar-owner" style={{ width: size, height: size, fontSize: size * 0.42 }} aria-label={person.name}>
        {initial}
      </span>
    )
  }
  const shape = person.agent?.shape ?? 'blob'
  const eyes = person.agent?.eyes ?? 'pill'
  const idle = eyes === 'pill' || eyes === 'tilted'
  const layout = EYE_LAYOUT[shape]
  const delays = idleDelays(person.id)
  const face = LEGACY_FACE.has(shape)
  const mouthY = layout.leftY + 7.5
  return (
    <svg
      className="avatar"
      width={size}
      height={size}
      viewBox="0 0 40 40"
      aria-label={person.name}
      data-shape={shape}
      data-eyes={eyes}
      data-idle={idle ? 'true' : undefined}
    >
      <g style={idle ? { animationDelay: `${delays.head}ms` } : undefined}>
        <path d={SHAPES[shape]} fill={person.color} />
        <g className="avatar-eyes" ref={eyesRef}>
          {idle ? (
            <g style={{ animationDelay: `${delays.head}ms` }}>
              {eyeNode(shape, 'left', eyes, delays.blink)}
              {eyeNode(shape, 'right', eyes, delays.blink)}
            </g>
          ) : (
            <>
              {eyeNode(shape, 'left', eyes, delays.blink)}
              {eyeNode(shape, 'right', eyes, delays.blink)}
            </>
          )}
        </g>
        {face && (
          <>
            <path
              className="avatar-brow"
              d={`M23.2 ${layout.leftY - 5.6}q2.2-1.8 4.4-0.2`}
              stroke="#141414"
              strokeWidth="1.3"
              strokeLinecap="round"
              fill="none"
            />
            <path className="avatar-mouth" d={`M15.5 ${mouthY}c2.5 2.2 6.5 2.2 9 0`} stroke="#141414" strokeWidth="1.8" strokeLinecap="round" fill="none" />
            <circle className="avatar-mouth-thinking" cx="20" cy={mouthY + 0.3} r="1.7" fill="#141414" />
          </>
        )}
      </g>
    </svg>
  )
}

interface AvatarClusterProps {
  people: Person[]
  size?: number
  /** Employee ids currently working, each shown as a dot in its own slot. */
  working?: ReadonlySet<string>
}

/** Overlapping avatars like a group-chat icon: up to three faces, then "+N". */
export function AvatarCluster({ people, size = 40, working }: AvatarClusterProps) {
  const shown = people.slice(0, 3)
  const rest = people.length - shown.length
  const workingHere = shown.filter((p) => working?.has(p.id))
  if (shown.length === 1 && shown[0]) return <Avatar person={shown[0]} size={size} working={workingHere.length === 1} />
  const small = Math.round(size * 0.72)
  const step = Math.round(size * 0.3)
  const width = small + step * (shown.length - 1)
  const waveSlot = new Map(workingHere.map((p, i) => [p.id, i]))
  const label = workingHere.length > 0 ? `${shown.map((p) => p.name).join(', ')} — ${workingHere.map((p) => p.name).join(' e ')} trabalhando` : undefined
  return (
    <span className="avatar-cluster-wrap">
      <span className="avatar-cluster" style={{ width, height: size }} {...(label ? { role: 'img', 'aria-label': label } : {})}>
        {shown.map((p, i) => (
          <span key={p.id} className="avatar-cluster-item" style={{ left: i * step, zIndex: shown.length - i }}>
            <Avatar person={p} size={small} working={working?.has(p.id)} cluster waveDelay={(waveSlot.get(p.id) ?? 0) * 0.53} />
          </span>
        ))}
      </span>
      {rest > 0 && <span className="avatar-cluster-more">+{rest}</span>}
    </span>
  )
}
