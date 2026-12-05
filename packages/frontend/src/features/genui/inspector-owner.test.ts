import { describe, expect, it, vi } from 'vitest'
import type { InspectorExec } from '@/features/inspector/inspector-probe'
import type { ProbeResult } from '@/features/inspector/server-inspector'
import { createInspectorOwner } from './inspector-owner'

function result(sessionId: string): ProbeResult {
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
      memoryUsedBytes: 1,
      memoryTotalBytes: 2,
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

describe('inspector owner', () => {
  it('merges repeated refresh clicks into one probe', async () => {
    const pending = deferred<{
      ok: true
      result: ProbeResult
    }>()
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
    const first = binding.refreshCurrentHost()
    const second = binding.refreshCurrentHost()
    expect(second).toBe(first)
    await Promise.resolve()
    expect(probe).toHaveBeenCalledTimes(1)
    pending.resolve({ ok: true, result: result('session-a') })
    await first
    expect(publish).toHaveBeenLastCalledWith('ready', result('session-a'))
  })

  it('drops a late result from the previous binding', async () => {
    const pending = deferred<{ ok: true; result: ProbeResult }>()
    const probe = vi.fn(() => pending.promise)
    let active = { hostId: 'host-a', sessionId: 'session-a' }
    const owner = createInspectorOwner({ exec: vi.fn() }, () => active, probe)
    const a = owner(active, 'surface-a', vi.fn())
    const publishB = vi.fn()
    const first = a.refreshCurrentHost()
    active = { hostId: 'host-b', sessionId: 'session-b' }
    const b = owner(active, 'surface-b', publishB)
    pending.resolve({ ok: true, result: result('session-a') })
    await first
    expect(publishB).not.toHaveBeenCalledWith(
      'ready',
      expect.anything(),
      undefined,
    )
    b.dispose()
  })

  it('cancels the active bridge request on dispose', async () => {
    const pending = deferred<{
      stdout: string
      stderr: string
      exitCode: number
      command: string
    }>()
    const cancel = vi.fn(() => Promise.resolve())
    const requestIds: string[] = []
    const exec: InspectorExec = {
      exec: vi.fn((_session, requestId) => {
        requestIds.push(requestId)
        return pending.promise
      }),
      cancel,
    }
    const probe = vi.fn(
      async (
        bridge: InspectorExec,
        options: { hostId: string; sessionId: string; requestId: string },
      ) => {
        await bridge.exec(options.sessionId, options.requestId, 'detect', 1)
        return {
          ok: true as const,
          result: result('session-a'),
        }
      },
    )
    const owner = createInspectorOwner(
      exec,
      () => ({ hostId: 'host-a', sessionId: 'session-a' }),
      probe,
    )
    const binding = owner(
      { hostId: 'host-a', sessionId: 'session-a' },
      'surface-a',
      vi.fn(),
    )
    void binding.refreshCurrentHost()
    await Promise.resolve()
    binding.dispose()
    expect(requestIds).toHaveLength(1)
    expect(cancel).toHaveBeenCalledWith(requestIds[0])
    pending.resolve({
      stdout: 'Linux',
      stderr: '',
      exitCode: 0,
      command: 'uname -s',
    })
  })

  it('rejects a replayed DOM action outside the freshness window', async () => {
    const probe = vi.fn().mockResolvedValue({
      ok: true as const,
      result: result('session-a'),
    })
    const owner = createInspectorOwner(
      { exec: vi.fn() },
      () => ({ hostId: 'host-a', sessionId: 'session-a' }),
      probe,
      { now: () => Date.parse('2026-12-04T00:01:00Z') },
    )
    const binding = owner(
      { hostId: 'host-a', sessionId: 'session-a' },
      'surface-a',
      vi.fn(),
    )
    const action = {
      version: '1.0',
      action: {
        name: 'refresh_inspector',
        surfaceId: 'surface-a',
        sourceComponentId: 'refresh',
        timestamp: '2026-12-04T00:00:00Z',
        context: {},
      },
    }
    await binding.onAction(action)
    expect(probe).not.toHaveBeenCalled()

    await binding.onAction({
      ...action,
      action: {
        ...action.action,
        timestamp: '2026-12-04T00:00:59Z',
      },
    })
    expect(probe).toHaveBeenCalledTimes(1)
  })

  it('does not let an old owner refresh after the active target changes', async () => {
    let active = { hostId: 'host-a', sessionId: 'session-a' }
    const probe = vi.fn().mockResolvedValue({
      ok: true as const,
      result: result('session-a'),
    })
    const owner = createInspectorOwner({ exec: vi.fn() }, () => active, probe, {
      now: () => Date.now(),
    })
    const a = owner(active, 'surface-a', vi.fn())
    active = { hostId: 'host-b', sessionId: 'session-b' }
    const b = owner(active, 'surface-b', vi.fn())

    await a.refreshCurrentHost()
    expect(probe).not.toHaveBeenCalled()
    await b.refreshCurrentHost()
    expect(probe).toHaveBeenCalledTimes(1)
    b.dispose()
  })

  it('does not publish a forged result from the same host on another session', async () => {
    const publish = vi.fn()
    const owner = createInspectorOwner(
      { exec: vi.fn() },
      () => ({ hostId: 'host-a', sessionId: 'session-a' }),
      vi
        .fn()
        .mockResolvedValue({ ok: true as const, result: result('session-z') }),
    )
    const binding = owner(
      { hostId: 'host-a', sessionId: 'session-a' },
      'surface-a',
      publish,
    )
    await binding.refreshCurrentHost()
    expect(publish).not.toHaveBeenCalledWith(
      'ready',
      expect.anything(),
      undefined,
    )
    expect(publish.mock.calls.at(-1)).toEqual(['error', null, 'failed'])
  })
})
