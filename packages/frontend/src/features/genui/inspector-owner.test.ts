import { describe, expect, it, vi } from 'vitest'
import type { InspectorExec } from '@/features/inspector/inspector-probe'
import type { ProbeResult } from '@/features/inspector/server-inspector'
import { createInspectorOwner } from './inspector-owner'

function result(sessionId: string): ProbeResult {
  return {
    hostId: 'host-a',
    sessionId,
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
    }>()
    const exec: InspectorExec = {
      exec: vi.fn(() => pending.promise),
      cancelLast: vi.fn(() => Promise.resolve()),
    }
    const probe = vi.fn(
      async (
        bridge: InspectorExec,
        options: { hostId: string; sessionId: string },
      ) => {
        await bridge.exec(options.sessionId, 'uname -s', 1)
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
    expect(exec.cancelLast).toHaveBeenCalledTimes(1)
    pending.resolve({ stdout: 'Linux', stderr: '', exitCode: 0 })
  })
})
