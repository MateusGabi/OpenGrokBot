import type { ProviderDef, ProviderLoad, ProviderQueueState } from '../shared/types.js'

/** Calls allowed per provider when the team file has no `maxConcurrent`. */
export const DEFAULT_MAX_CONCURRENT = 3
/** A queued call that waits longer than this fails with a clear congestion error. */
export const DEFAULT_QUEUE_TIMEOUT_MS = 5 * 60_000
/** Short provider-wide pause after a transient failure. Authentication failures skip it. */
export const DEFAULT_BACKOFF_MS = 2_000

export type ProviderFailureKind = 'transient' | 'auth'

export class GateCancelledError extends Error {
  constructor(message = 'The provider call was cancelled before it started.') {
    super(message)
    this.name = 'GateCancelledError'
  }
}

export class GateCongestionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GateCongestionError'
  }
}

const AUTH_RE = /\b(?:401|403)\b|unauthoriz|forbidden|authenticat|not logged in|not signed in|invalid api key|api key (?:is )?(?:invalid|expired|revoked)|(?:token|credentials?) (?:expired|revoked|invalid)/i
const TRANSIENT_RE = /\b(?:408|429|5\d\d)\b|timeout|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|EPIPE|socket hang up|overloaded|temporarily unavailable|try again|rate.?limit|too many requests|network (?:error|failure)/i

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : typeof err === 'string' ? err : ''
}

/** Auth wins over transient so a bad login never sleeps and retries. */
export function classifyProviderError(message: string | undefined): ProviderFailureKind | undefined {
  if (!message) return undefined
  if (AUTH_RE.test(message)) return 'auth'
  if (TRANSIENT_RE.test(message)) return 'transient'
  return undefined
}

function isTransientFailure(err: unknown): boolean {
  const message = errorMessage(err)
  return classifyProviderError(message) === 'transient'
}

function limitOf(provider: ProviderDef): number {
  const value = provider.maxConcurrent
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : DEFAULT_MAX_CONCURRENT
}

export interface GateRunOptions<T> {
  /** Team key of the provider; each provider gets its own pool. */
  providerId: string
  provider: ProviderDef
  conversationId?: string
  /** What this call is doing, shown when it times out in the queue. */
  reason?: string
  signal?: AbortSignal
  queueTimeoutMs?: number
  /** Fires while the call is waiting; called again when its position changes. */
  onQueued?: (state: ProviderQueueState) => void
  /** Fires when a slot opens and the call is about to run. */
  onStart?: () => void
  /** Last-moment cancellation check (e.g. a newer owner message arrived). */
  shouldRun?: () => boolean
  /** Classifies the value a runner returns without throwing (e.g. TurnResult.error). */
  classify?: (value: T) => ProviderFailureKind | undefined
  run: () => Promise<T>
}

export interface GateRunner {
  run<T>(options: GateRunOptions<T>): Promise<T>
}

/** Handle returned by a gate clock. Production timers can unref the event loop. */
export interface GateTimer {
  unref?: () => void
}

/** Injectable time source so a test can advance queue and backoff time without waiting. */
export interface GateClock {
  now(): number
  setTimeout(callback: () => void, delayMs: number): GateTimer
  clearTimeout(timer: GateTimer): void
}

const systemClock: GateClock = {
  now: () => Date.now(),
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (timer) => clearTimeout(timer as NodeJS.Timeout),
}

export interface ProviderGateOptions {
  queueTimeoutMs?: number
  backoffMs?: number
  /** Defaults to Date.now and the Node timers; tests pass a manual clock. */
  clock?: GateClock
}

interface Waiter {
  conversationId?: string
  enqueuedAt: number
  reason?: string
  timer?: GateTimer
  detach?: () => void
  run: () => Promise<unknown>
  resolve: (value: unknown) => void
  reject: (error: unknown) => void
  onQueued?: (state: ProviderQueueState) => void
  onStart?: () => void
  shouldRun?: () => boolean
  classify?: (value: unknown) => ProviderFailureKind | undefined
}

interface Lane {
  providerId: string
  providerLabel: string
  limit: number
  active: number
  queue: Waiter[]
  backoffUntil: number
  backoffTimer?: GateTimer
}

/**
 * The single outbound gate. Every provider call (chat turns, routing and background
 * memory updates) goes through one FIFO semaphore per provider, with a short
 * provider-wide backoff after transient failures.
 */
export class ProviderGate implements GateRunner {
  private readonly lanes = new Map<string, Lane>()
  private readonly queueTimeoutMs: number
  private readonly backoffMs: number
  private readonly clock: GateClock

  constructor(options: ProviderGateOptions = {}) {
    this.queueTimeoutMs = options.queueTimeoutMs ?? DEFAULT_QUEUE_TIMEOUT_MS
    this.backoffMs = options.backoffMs ?? DEFAULT_BACKOFF_MS
    this.clock = options.clock ?? systemClock
  }

  run<T>(options: GateRunOptions<T>): Promise<T> {
    if (options.signal?.aborted) {
      return Promise.reject(new GateCancelledError('The provider call was cancelled before it started.'))
    }
    if (options.shouldRun && !options.shouldRun()) {
      return Promise.reject(new GateCancelledError('The provider call was superseded before it started.'))
    }

    const lane = this.laneFor(options.providerId, options.provider)
    const timeoutMs = options.queueTimeoutMs ?? this.queueTimeoutMs

    return new Promise<T>((resolve, reject) => {
      const waiter: Waiter = {
        enqueuedAt: this.clock.now(),
        run: options.run as () => Promise<unknown>,
        resolve: (value) => resolve(value as T),
        reject,
        ...(options.conversationId ? { conversationId: options.conversationId } : {}),
        ...(options.reason ? { reason: options.reason } : {}),
        ...(options.onQueued ? { onQueued: options.onQueued } : {}),
        ...(options.onStart ? { onStart: options.onStart } : {}),
        ...(options.shouldRun ? { shouldRun: options.shouldRun } : {}),
        ...(options.classify ? { classify: options.classify as (value: unknown) => ProviderFailureKind | undefined } : {}),
      }
      if (options.signal) {
        const onAbort = (): void => {
          this.cancelWaiter(lane, waiter, new GateCancelledError('Waiting for a provider slot was cancelled.'))
        }
        options.signal.addEventListener('abort', onAbort, { once: true })
        waiter.detach = () => options.signal?.removeEventListener('abort', onAbort)
      }

      lane.queue.push(waiter)
      const timer = this.clock.setTimeout(() => {
        this.cancelWaiter(lane, waiter, new GateCongestionError(this.congestionMessage(lane, waiter, timeoutMs)))
      }, timeoutMs)
      timer.unref?.()
      waiter.timer = timer

      // Pump first: a call that gets a free slot should not flash as queued.
      this.pump(lane)
    })
  }

  /** Live load for one provider. */
  status(providerId: string, provider: ProviderDef): ProviderLoad {
    const lane = this.lanes.get(providerId)
    const load: ProviderLoad = {
      active: lane?.active ?? 0,
      queued: lane?.queue.length ?? 0,
      limit: limitOf(provider),
    }
    if (lane && lane.backoffUntil > this.clock.now()) load.backoffUntil = lane.backoffUntil
    return load
  }

  /**
   * Remove queued calls for a conversation. Running calls are untouched; they get the
   * round's AbortSignal instead. Returns how many queued items were cancelled.
   */
  cancelConversation(conversationId: string, reason = 'The conversation stopped.'): number {
    let cancelled = 0
    for (const lane of this.lanes.values()) {
      for (const waiter of [...lane.queue]) {
        if (waiter.conversationId !== conversationId) continue
        if (this.cancelWaiter(lane, waiter, new GateCancelledError(reason))) cancelled++
      }
    }
    return cancelled
  }

  private laneFor(providerId: string, provider: ProviderDef): Lane {
    let lane = this.lanes.get(providerId)
    if (!lane) {
      lane = {
        providerId,
        providerLabel: provider.label,
        limit: limitOf(provider),
        active: 0,
        queue: [],
        backoffUntil: 0,
      }
      this.lanes.set(providerId, lane)
    }
    // A saved team can change the ceiling without a restart.
    lane.providerLabel = provider.label
    lane.limit = limitOf(provider)
    return lane
  }

  private pump(lane: Lane): void {
    while (lane.queue.length > 0 && lane.active < lane.limit) {
      if (lane.backoffUntil > this.clock.now()) {
        this.scheduleBackoff(lane)
        break
      }
      const waiter = lane.queue.shift()
      if (!waiter) break
      this.start(lane, waiter)
    }
    this.notifyQueue(lane)
  }

  private start(lane: Lane, waiter: Waiter): void {
    this.dispose(waiter)
    if (waiter.shouldRun && !waiter.shouldRun()) {
      waiter.reject(new GateCancelledError('The provider call was superseded before it started.'))
      return
    }
    try {
      waiter.onStart?.()
    } catch {
      // A broken UI callback must not lose the provider call.
    }
    lane.active++
    let result: Promise<unknown>
    try {
      result = Promise.resolve(waiter.run())
    } catch (err) {
      result = Promise.reject(err)
    }
    result
      .then(
        (value) => {
          if (waiter.classify?.(value) === 'transient') this.applyBackoff(lane)
          waiter.resolve(value)
        },
        (err) => {
          if (isTransientFailure(err)) this.applyBackoff(lane)
          waiter.reject(err)
        },
      )
      .finally(() => {
        lane.active--
        this.notifyQueue(lane)
        this.pump(lane)
      })
    this.notifyQueue(lane)
  }

  private cancelWaiter(lane: Lane, waiter: Waiter, error: Error): boolean {
    const index = lane.queue.indexOf(waiter)
    if (index === -1) return false
    lane.queue.splice(index, 1)
    this.dispose(waiter)
    waiter.reject(error)
    this.notifyQueue(lane)
    return true
  }

  private dispose(waiter: Waiter): void {
    if (waiter.timer) {
      this.clock.clearTimeout(waiter.timer)
      waiter.timer = undefined
    }
    waiter.detach?.()
    waiter.detach = undefined
  }

  private notifyQueue(lane: Lane): void {
    lane.queue.forEach((waiter, index) => {
      if (!waiter.onQueued) return
      try {
        waiter.onQueued({
          providerId: lane.providerId,
          providerLabel: lane.providerLabel,
          position: index + 1,
          ahead: index,
          active: lane.active,
          limit: lane.limit,
          waitingSince: waiter.enqueuedAt,
          reason: `${lane.providerLabel} is running ${lane.active}/${lane.limit} calls; ${index} ahead in the queue`,
        })
      } catch {
        // The queue must keep moving even if a UI listener throws.
      }
    })
  }

  private applyBackoff(lane: Lane): void {
    if (this.backoffMs <= 0) return
    lane.backoffUntil = Math.max(lane.backoffUntil, this.clock.now() + this.backoffMs)
    this.scheduleBackoff(lane)
  }

  private scheduleBackoff(lane: Lane): void {
    if (lane.backoffTimer) this.clock.clearTimeout(lane.backoffTimer)
    const delay = Math.max(0, lane.backoffUntil - this.clock.now())
    lane.backoffTimer = this.clock.setTimeout(() => {
      lane.backoffTimer = undefined
      this.pump(lane)
    }, delay)
    lane.backoffTimer.unref?.()
  }

  private congestionMessage(lane: Lane, waiter: Waiter, timeoutMs: number): string {
    const seconds = Math.max(1, Math.round(timeoutMs / 1000))
    const doing = waiter.reason ? ` for ${waiter.reason}` : ''
    return `${lane.providerLabel} is congested: no call slot freed within ${seconds}s (${lane.active}/${lane.limit} running, ${lane.queue.length} waiting)${doing}. Try again shortly.`
  }
}

/** The one gate shared by chat turns, the router and background memory updates. */
export const providerGate = new ProviderGate()
