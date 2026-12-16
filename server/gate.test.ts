import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { classifyProviderError, GateCancelledError, GateCongestionError, ProviderGate, type GateClock, type GateRunOptions, type GateRunner, type GateTimer } from './gate.js'
import { Memory } from './memory.js'
import { parseProvider, parseTeam } from './team.js'
import type { ProviderDef, ProviderQueueState } from '../shared/types.js'

function claude(limit?: number): ProviderDef {
  return { kind: 'claude', label: 'Claude', ...(limit ? { maxConcurrent: limit } : {}) }
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

interface FakeTimer extends GateTimer {
  readonly id: number
}

/**
 * A manual clock so queue timeouts and backoffs advance on demand instead of waiting
 * on real (and unref'd) timers, which can let the test event loop resolve mid-test.
 */
class FakeClock implements GateClock {
  private current = 0
  private nextId = 1
  private readonly timers = new Map<number, { at: number; callback: () => void }>()

  now(): number {
    return this.current
  }

  setTimeout(callback: () => void, delayMs: number): FakeTimer {
    const id = this.nextId++
    this.timers.set(id, { at: this.current + Math.max(0, delayMs), callback })
    return { id, unref: () => {} }
  }

  clearTimeout(timer: GateTimer): void {
    this.timers.delete((timer as FakeTimer).id)
  }

  /** Advance virtual time, firing due timers in order and letting promises settle between them. */
  async advanceBy(delayMs: number): Promise<void> {
    const target = this.current + delayMs
    await tick()
    for (;;) {
      const due = [...this.timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort(([leftId, left], [rightId, right]) => left.at - right.at || leftId - rightId)[0]
      if (!due) break
      const [id, timer] = due
      this.timers.delete(id)
      this.current = Math.max(this.current, timer.at)
      timer.callback()
      await tick()
    }
    this.current = target
    await tick()
  }
}

test('gate runs at most the provider ceiling and drains the rest FIFO', async () => {
  const gate = new ProviderGate({ queueTimeoutMs: 2_000, clock: new FakeClock() })
  const provider = claude(3)
  const started: number[] = []
  const releases = new Map<number, () => void>()
  const queueStates: ProviderQueueState[] = []
  let active = 0
  let max = 0

  const jobs = [0, 1, 2, 3, 4].map((i) => {
    const release = deferred()
    releases.set(i, release.resolve)
    return gate.run({
      providerId: 'claude',
      provider,
      ...(i === 4 ? { onQueued: (state: ProviderQueueState) => queueStates.push(state) } : {}),
      run: async () => {
        active++
        max = Math.max(max, active)
        started.push(i)
        await release.promise
        active--
        return i
      },
    })
  })

  assert.equal(max, 3, 'the fourth call waits even though five were ready')
  assert.deepEqual(started, [0, 1, 2])
  assert.equal(gate.status('claude', provider).active, 3)
  assert.equal(gate.status('claude', provider).queued, 2)
  assert.equal(queueStates.at(-1)?.position, 2)
  assert.match(queueStates.at(-1)?.reason ?? '', /Claude is running 3\/3 calls/)

  releases.get(1)!()
  await tick()
  assert.deepEqual(started, [0, 1, 2, 3], 'the oldest waiter takes the freed slot')
  assert.equal(max, 3)

  releases.get(0)!()
  releases.get(2)!()
  releases.get(3)!()
  await tick()
  assert.deepEqual(started, [0, 1, 2, 3, 4])

  releases.get(4)!()
  assert.deepEqual(await Promise.all(jobs), [0, 1, 2, 3, 4], 'every call completes without losing a response')
})

test('each provider has its own pool', async () => {
  const gate = new ProviderGate({ queueTimeoutMs: 2_000, clock: new FakeClock() })
  const claudeDef = claude(1)
  const codexDef: ProviderDef = { kind: 'codex', label: 'Codex', maxConcurrent: 1 }
  const releaseClaude = deferred()
  const releaseCodex = deferred()
  const started: string[] = []

  const first = gate.run({
    providerId: 'claude',
    provider: claudeDef,
    run: async () => {
      started.push('claude')
      await releaseClaude.promise
    },
  })
  const second = gate.run({
    providerId: 'codex',
    provider: codexDef,
    run: async () => {
      started.push('codex')
      await releaseCodex.promise
    },
  })

  assert.deepEqual(started, ['claude', 'codex'], 'one busy provider does not hold the other')
  assert.equal(gate.status('claude', claudeDef).active, 1)
  assert.equal(gate.status('codex', codexDef).active, 1)

  releaseClaude.resolve()
  releaseCodex.resolve()
  await Promise.all([first, second])
})

test('cancelling a conversation removes its queued turn before it runs', async () => {
  const gate = new ProviderGate({ queueTimeoutMs: 2_000, clock: new FakeClock() })
  const provider = claude(1)
  const release = deferred()
  const started: string[] = []

  const first = gate.run({
    providerId: 'claude',
    provider,
    conversationId: 'c1',
    run: async () => {
      started.push('first')
      await release.promise
    },
  })
  const queued = gate.run({
    providerId: 'claude',
    provider,
    conversationId: 'c1',
    run: async () => {
      started.push('cancelled')
    },
  })
  const other = gate.run({
    providerId: 'claude',
    provider,
    conversationId: 'c2',
    run: async () => {
      started.push('other')
    },
  })

  assert.equal(gate.cancelConversation('c1', 'stopped'), 1)
  await assert.rejects(queued, (err: unknown) => err instanceof GateCancelledError)
  assert.equal(gate.status('claude', provider).queued, 1, 'only the other conversation is still waiting')

  release.resolve()
  await Promise.all([first, other])
  assert.deepEqual(started, ['first', 'other'], 'the cancelled turn never executes')
})

test('a queued turn that a newer message superseded never starts', async () => {
  const gate = new ProviderGate({ queueTimeoutMs: 2_000, clock: new FakeClock() })
  const provider = claude(1)
  const release = deferred()
  let superseded = false
  let ran = false

  const first = gate.run({
    providerId: 'claude',
    provider,
    run: () => release.promise,
  })
  const late = gate.run({
    providerId: 'claude',
    provider,
    shouldRun: () => !superseded,
    run: async () => {
      ran = true
    },
  })

  superseded = true
  release.resolve()
  await first
  await assert.rejects(late, (err: unknown) => err instanceof GateCancelledError)
  assert.equal(ran, false)
})

test('a queued call that exceeds the maximum wait fails with a clear congestion error', async () => {
  const clock = new FakeClock()
  const gate = new ProviderGate({ queueTimeoutMs: 5_000, clock })
  const provider = claude(1)
  const release = deferred()

  const first = gate.run({
    providerId: 'claude',
    provider,
    run: () => release.promise,
  })
  const queued = gate.run({
    providerId: 'claude',
    provider,
    queueTimeoutMs: 20,
    run: async () => 'should not run',
  })

  const congestion = assert.rejects(queued, (err: unknown) => {
    assert.ok(err instanceof GateCongestionError)
    assert.match(err.message, /Claude is congested/)
    assert.match(err.message, /no call slot freed/)
    return true
  })
  await clock.advanceBy(20)
  await congestion
  assert.equal(gate.status('claude', provider).queued, 0)

  release.resolve()
  await first
})

test('transient failures pause the pool briefly; authentication failures do not', async () => {
  const provider = claude(1)
  const clock = new FakeClock()
  const transientGate = new ProviderGate({ queueTimeoutMs: 2_000, backoffMs: 40, clock })
  const classify = (value: { error?: string }): 'transient' | 'auth' | undefined => classifyProviderError(value.error)

  await transientGate.run({
    providerId: 'claude',
    provider,
    classify,
    run: async () => ({ error: '429 Too Many Requests' }),
  })
  assert.ok((transientGate.status('claude', provider).backoffUntil ?? 0) > clock.now())

  const started: string[] = []
  const next = transientGate.run({
    providerId: 'claude',
    provider,
    run: async () => {
      started.push('after-transient')
    },
  })
  await tick()
  assert.deepEqual(started, [], 'the next call waits out the short backoff')
  await clock.advanceBy(40)
  await next
  assert.deepEqual(started, ['after-transient'])

  const authGate = new ProviderGate({ queueTimeoutMs: 2_000, backoffMs: 1_000, clock: new FakeClock() })
  await authGate.run({
    providerId: 'claude',
    provider,
    classify,
    run: async () => ({ error: '401 Unauthorized: invalid api key' }),
  })
  assert.equal(authGate.status('claude', provider).backoffUntil, undefined, 'auth never triggers backoff')

  const afterAuth: string[] = []
  await authGate.run({
    providerId: 'claude',
    provider,
    run: async () => {
      afterAuth.push('after-auth')
    },
  })
  assert.deepEqual(afterAuth, ['after-auth'], 'auth fails immediately instead of holding the pool')
})

test('provider error classification puts authentication before transient', () => {
  assert.equal(classifyProviderError('401 Unauthorized'), 'auth')
  assert.equal(classifyProviderError('invalid api key'), 'auth')
  assert.equal(classifyProviderError('429 Too Many Requests'), 'transient')
  assert.equal(classifyProviderError('Download multimodal file timed out'), 'transient')
  assert.equal(classifyProviderError('the agent said something odd'), undefined)
})

test('memory updates go through the same gate as chat turns', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ogb-gate-memory-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  const team = parseTeam(
    {
      company: 'T',
      owner: { id: 'user', name: 'Boss', title: 'CEO' },
      workspace: '.',
      providers: {},
      agents: [{ id: 'a', name: 'A', role: 'Engineer', color: '#fff', shape: 'blob', provider: 'claude', model: 'm', effort: 'low', personality: 'p', tools: [], mcpServers: [] }],
      skills: {},
      settings: {},
    },
    '.',
  )
  const calls: GateRunOptions<unknown>[] = []
  const fakeGate: GateRunner = {
    run<T>(options: GateRunOptions<T>): Promise<T> {
      calls.push(options as unknown as GateRunOptions<unknown>)
      return Promise.reject(new GateCancelledError('test stopped before the SDK call'))
    },
  }
  const memory = new Memory(dir, fakeGate)

  await memory.update(team, team.agents[0]!, [
    { id: 'm1', conversationId: 'c', authorId: 'user', text: 'Remember the deploy path.', createdAt: 1, status: 'done' },
  ])

  assert.equal(calls.length, 1, 'the background update is not allowed to bypass the gate')
  assert.equal(calls[0]?.providerId, 'claude')
  assert.match(calls[0]?.reason ?? '', /memory update/)
})

test('the provider ceiling is optional, validated, and defaults to three', () => {
  const team = parseTeam(
    {
      company: 'T',
      owner: { id: 'user', name: 'Boss', title: 'CEO' },
      workspace: '.',
      providers: { claude: { kind: 'claude', label: 'Claude', maxConcurrent: 5 } },
      agents: [{ id: 'a', name: 'A', role: 'R', color: '#fff', shape: 'blob', provider: 'claude', model: 'm', effort: 'low', personality: 'p', tools: [], mcpServers: [] }],
      skills: {},
      settings: {},
    },
    '.',
  )

  assert.equal(team.providers.claude?.maxConcurrent, 5)
  assert.equal(team.providers.codex?.maxConcurrent, undefined, 'old providers keep no explicit ceiling')
  assert.equal(new ProviderGate().status('codex', team.providers.codex!).limit, 3, 'the missing ceiling reads as 3')

  assert.throws(() => parseProvider({ kind: 'claude', maxConcurrent: 0 }, 'p'), /maxConcurrent/)
  assert.throws(() => parseProvider({ kind: 'claude', maxConcurrent: 2.5 }, 'p'), /maxConcurrent/)
  assert.throws(() => parseProvider({ kind: 'claude', maxConcurrent: 21 }, 'p'), /maxConcurrent/)
})
