/**
 * O02, O04, O05, O06 and the Retry half of O07.
 *
 * These are identity tests, not call-count tests: each one asserts which
 * surface's state a result reached, or did not reach. A mock having been called
 * is not evidence that the wrong surface stayed untouched.
 */
import { describe, expect, it, vi } from 'vitest'
import type { InspectorExec } from '@/features/inspector/inspector-probe'
import type { ProbeResult } from '@/features/inspector/server-inspector'
import { createInspectorOwner } from './inspector-owner'

type Outcome =
  | { ok: true; result: ProbeResult }
  | { ok: false; reason: 'failed'; message: string }

function result(sessionId: string, memory: number): ProbeResult {
  return {
    hostId: 'host-a',
    sessionId,
    platform: 'linux',
    observedAt: 10,
    ttlMs: 60_000,
    source: ['test'],
    samplingWindowMs: null,
    metrics: {
      load1: 0,
      load5: null,
      load15: null,
      uptimeSeconds: 1,
      memoryUsedBytes: memory,
      memoryTotalBytes: 100,
      diskUsedBytes: 1,
      diskTotalBytes: 2,
      cpuPercent: null,
      os: 'Linux',
    },
    notes: [],
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(next => {
    resolve = next
  })
  return { promise, resolve }
}

describe('inspector owner lifecycle', () => {
  it('O01: a switch starts B while A is still in flight, without waiting for A', async () => {
    /*
     * The regression this pins: A's settlement used to be a promise shared by every
     * binding, so B's first probe chained behind it. By the time B's probe ran, its
     * captured target no longer matched `live()`, so the result was dropped and the
     * user saw `loading → error` after switching hosts.
     */
    const runs: Array<ReturnType<typeof deferred<Outcome>>> = []
    const probe = vi.fn(() => {
      const pending = deferred<Outcome>()
      runs.push(pending)
      return pending.promise
    })
    let active = { hostId: 'host-a', sessionId: 'session-a' }
    const owner = createInspectorOwner({ exec: vi.fn() }, () => active, probe)

    const bindingA = owner(active, 'surface-a', vi.fn())
    void bindingA.refreshCurrentHost()
    await Promise.resolve()
    expect(probe).toHaveBeenCalledTimes(1)

    active = { hostId: 'host-b', sessionId: 'session-b' }
    const publishB = vi.fn()
    const bindingB = owner(active, 'surface-b', publishB)
    void bindingB.refreshCurrentHost()
    await Promise.resolve()

    // B must not be queued behind A; one probe per host is the contract.
    expect(probe).toHaveBeenCalledTimes(2)
    const secondCall = probe.mock.calls.at(1) as unknown as [
      unknown,
      { hostId: string; sessionId: string },
    ]
    expect(secondCall[1]).toMatchObject({
      hostId: 'host-b',
      sessionId: 'session-b',
    })

    runs[1].resolve({
      ok: true,
      result: { ...result('session-b', 7), hostId: 'host-b' },
    })
    await Promise.resolve()
    expect(publishB.mock.calls.at(-1)?.[0]).toBe('ready')

    // A's late result is still dropped.
    runs[0].resolve({ ok: true, result: result('session-a', 42) })
    await Promise.resolve()
    expect(publishB.mock.calls.at(-1)?.[0]).toBe('ready')
  })

  it('O02: an A → B → A return keeps the old A generation out of the new A', async () => {
    const runs: Array<ReturnType<typeof deferred<Outcome>>> = []
    const probe = vi.fn(() => {
      const pending = deferred<Outcome>()
      runs.push(pending)
      return pending.promise
    })
    let active = { hostId: 'host-a', sessionId: 'session-a' }
    const owner = createInspectorOwner({ exec: vi.fn() }, () => active, probe)

    const oldA = owner(active, 'surface-a1', vi.fn())
    const oldARun = oldA.refreshCurrentHost()
    await Promise.resolve()

    active = { hostId: 'host-b', sessionId: 'session-b' }
    const publishB = vi.fn()
    owner(active, 'surface-b', publishB)

    active = { hostId: 'host-a', sessionId: 'session-a' }
    const publishNewA = vi.fn()
    const newA = owner(active, 'surface-a2', publishNewA)

    runs[0].resolve({ ok: true, result: result('session-a', 42) })
    await oldARun

    expect(publishNewA.mock.calls).toEqual([['loading', null]])
    expect(publishB.mock.calls).toEqual([['loading', null]])

    const freshRun = newA.refreshCurrentHost()
    await Promise.resolve()
    expect(probe).toHaveBeenCalledTimes(2)
    runs[1].resolve({ ok: true, result: result('session-a', 7) })
    await freshRun

    expect(publishNewA).toHaveBeenCalledWith('ready', result('session-a', 7))
    expect(publishNewA).not.toHaveBeenCalledWith(
      'ready',
      result('session-a', 42),
    )
  })

  it('O04: closing one of two parallel surfaces cancels only its own request', async () => {
    const pendingBySurface = new Map<
      string,
      ReturnType<typeof deferred<Outcome>>
    >()
    const requestIds: string[] = []
    const probeMock = (
      _exec: InspectorExec,
      options: { surfaceId?: string; requestId: string },
    ) => {
      const pending = deferred<Outcome>()
      pendingBySurface.set(options.requestId, pending)
      requestIds.push(options.requestId)
      return pending.promise
    }
    const probe = vi.fn(probeMock)
    const cancel = vi.fn(() => Promise.resolve())
    const bridge: InspectorExec = { exec: vi.fn(), cancel }
    const readActive = () => ({ hostId: 'host-a', sessionId: 'session-a' })
    const firstOwner = createInspectorOwner(bridge, readActive, probe)
    const secondOwner = createInspectorOwner(bridge, readActive, probe)
    const publishFirst = vi.fn()
    const publishSecond = vi.fn()
    const first = firstOwner(
      { hostId: 'host-a', sessionId: 'session-a' },
      'surface-one',
      publishFirst,
    )
    const second = secondOwner(
      { hostId: 'host-a', sessionId: 'session-a' },
      'surface-two',
      publishSecond,
    )
    const firstRun = first.refreshCurrentHost()
    const secondRun = second.refreshCurrentHost()
    await Promise.resolve()
    expect(pendingBySurface.size).toBe(2)

    const firstRequest = requestIds[0]
    const secondRequest = requestIds[1]
    first.dispose()

    expect(cancel.mock.calls).toEqual([[firstRequest]])
    expect(secondRequest).not.toBe(firstRequest)

    pendingBySurface.get(firstRequest)!.resolve({
      ok: true,
      result: result('session-a', 1),
    })
    pendingBySurface.get(secondRequest)!.resolve({
      ok: true,
      result: result('session-a', 2),
    })
    await firstRun
    await secondRun

    expect(publishFirst).not.toHaveBeenCalledWith('ready', expect.anything())
    expect(publishSecond).toHaveBeenCalledWith('ready', result('session-a', 2))
    second.dispose()
    /*
     * A finished request has no in-flight slot left to cancel: disposing the
     * second surface now must not invent a cancel for a request that already
     * settled, and must never cancel the first one a second time.
     */
    expect(cancel.mock.calls).toEqual([[firstRequest]])
  })

  it('O05: the Inspector and the AI dock do not cancel or overwrite each other', async () => {
    const pending: Array<ReturnType<typeof deferred<Outcome>>> = []
    const requestIds: string[] = []
    const probe = vi.fn(
      (
        _exec: InspectorExec,
        options: { hostId: string; sessionId: string; requestId: string },
      ) => {
        const next = deferred<Outcome>()
        pending.push(next)
        requestIds.push(options.requestId)
        return next.promise
      },
    )
    const cancel = vi.fn(() => Promise.resolve())
    const bridge: InspectorExec = { exec: vi.fn(), cancel }
    const readActive = () => ({ hostId: 'host-a', sessionId: 'session-a' })
    const inspectorOwner = createInspectorOwner(bridge, readActive, probe)
    const dockOwner = createInspectorOwner(bridge, readActive, probe)
    const publishInspector = vi.fn()
    const publishDock = vi.fn()
    const inspector = inspectorOwner(
      { hostId: 'host-a', sessionId: 'session-a' },
      'inspector-surface',
      publishInspector,
    )
    const dock = dockOwner(
      { hostId: 'host-a', sessionId: 'session-a' },
      'dock-surface',
      publishDock,
    )
    const inspectorRun = inspector.refreshCurrentHost()
    const dockRun = dock.refreshCurrentHost()
    await Promise.resolve()

    const inspectorRequest = requestIds[0]
    const dockRequest = requestIds[1]
    dock.dispose()
    expect(cancel.mock.calls).toEqual([[dockRequest]])

    pending[0].resolve({ ok: true, result: result('session-a', 80) })
    pending[1].resolve({ ok: true, result: result('session-a', 20) })
    await inspectorRun
    await dockRun

    expect(publishInspector).toHaveBeenCalledWith(
      'ready',
      result('session-a', 80),
    )
    expect(publishInspector).not.toHaveBeenCalledWith(
      'ready',
      result('session-a', 20),
    )
    expect(publishDock).not.toHaveBeenCalledWith('ready', expect.anything())
    expect(inspectorRequest).not.toBe(dockRequest)
    inspector.dispose()
  })

  it('O06: dispose stops late updates and the closed card cannot refresh again', async () => {
    const pending = deferred<Outcome>()
    const probe = vi.fn(() => pending.promise)
    const owner = createInspectorOwner(
      { exec: vi.fn() },
      () => ({ hostId: 'host-a', sessionId: 'session-a' }),
      probe,
    )
    const publish = vi.fn()
    const binding = owner(
      { hostId: 'host-a', sessionId: 'session-a' },
      'surface-a',
      publish,
    )
    const run = binding.refreshCurrentHost()
    await Promise.resolve()
    expect(probe).toHaveBeenCalledTimes(1)

    binding.dispose()
    const beforeLateResult = publish.mock.calls.length
    pending.resolve({ ok: true, result: result('session-a', 5) })
    await run
    expect(publish.mock.calls).toHaveLength(beforeLateResult)

    await binding.refreshCurrentHost()
    expect(probe).toHaveBeenCalledTimes(1)
  })

  it('O07: Retry after an error allocates a new request instead of replaying the failed one', async () => {
    const pending: Array<ReturnType<typeof deferred<Outcome>>> = []
    const requestIds: string[] = []
    const probe = vi.fn(
      (
        _exec: InspectorExec,
        options: { hostId: string; sessionId: string; requestId: string },
      ) => {
        const next = deferred<Outcome>()
        pending.push(next)
        requestIds.push(options.requestId)
        return next.promise
      },
    )
    const owner = createInspectorOwner(
      { exec: vi.fn() },
      () => ({ hostId: 'host-a', sessionId: 'session-a' }),
      probe,
    )
    const publish = vi.fn()
    const binding = owner(
      { hostId: 'host-a', sessionId: 'session-a' },
      'surface-a',
      publish,
    )

    const failed = binding.refreshCurrentHost()
    await Promise.resolve()
    pending[0].resolve({ ok: false, reason: 'failed', message: 'boom' })
    await failed
    expect(publish).toHaveBeenCalledWith('error', null, 'failed')

    const retried = binding.refreshCurrentHost()
    const duplicate = binding.refreshCurrentHost()
    expect(duplicate).toBe(retried)
    await Promise.resolve()
    expect(probe).toHaveBeenCalledTimes(2)
    expect(requestIds[0]).not.toBe(requestIds[1])
    // No successful reading exists yet, so Retry is still the initial load.
    expect(publish).toHaveBeenCalledWith('loading', null)

    pending[1].resolve({ ok: true, result: result('session-a', 9) })
    await retried
    expect(publish).toHaveBeenCalledWith('ready', result('session-a', 9))
  })
})
