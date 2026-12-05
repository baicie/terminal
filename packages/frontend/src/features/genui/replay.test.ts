import type { GenUiController } from '@zeus-web/genui'
import { createGenUiController } from '@zeus-web/genui'
import { describe, expect, it, vi } from 'vitest'
import type { InspectorExec } from '@/features/inspector/inspector-probe'
import type { ProbeResult } from '@/features/inspector/server-inspector'
import { createInspectorOwner } from './inspector-owner'
import {
  createServerResourceSurface,
  projectPhase,
  projectProbeResult,
  type ResourceLabels,
} from './server-resource'

/**
 * The synthetic Inspector replay from the design, driven through the same
 * owner, projection and GenUI controller used by the Terminal card. The
 * 50%→63% values here are fixture data, not real readings; real readings come
 * from the WKWebView acceptance case.
 */
const labels: ResourceLabels = {
  title: 'Server resources',
  memory: 'Memory',
  disk: 'Disk',
  cpu: 'CPU',
  load1: 'Load',
  memoryDetail: 'Memory detail',
  diskDetail: 'Disk detail',
  uptime: 'Uptime',
  observedAt: 'Observed',
  source: 'Collected with',
  refresh: 'Refresh',
  loading: 'Collecting',
  refreshing: 'Refreshing',
  ready: 'Collected',
  stale: 'Stale',
  notCollected: '—',
  failure: 'Refresh failed',
}

const TARGET = {
  hostId: 'fixture-host-a',
  sessionId: 'fixture-session-a',
  hostLabel: 'fixture-a',
}

function probe(
  sessionId: string,
  observedAt: number,
  memoryUsedBytes: number,
): ProbeResult {
  return {
    hostId: 'fixture-host-a',
    sessionId,
    observedAt,
    ttlMs: 60_000,
    source: ['fixture'],
    samplingWindowMs: null,
    metrics: {
      load1: 0,
      load5: 0.1,
      load15: 0.2,
      uptimeSeconds: 90_000,
      memoryUsedBytes,
      memoryTotalBytes: 1024,
      diskUsedBytes: 768,
      diskTotalBytes: 1024,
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

describe('synthetic inspector replay', () => {
  it('replays 50% → 63%, retains the node and model, and preserves the last value on failure', async () => {
    const first = deferred<{ ok: true; result: ProbeResult }>()
    const second = deferred<{ ok: true; result: ProbeResult }>()
    const third = deferred<{ ok: false; reason: 'denied'; message: string }>()
    const fourth = deferred<{ ok: true; result: ProbeResult }>()
    const calls = [first.promise, second.promise, third.promise, fourth.promise]
    const probeMock = vi.fn(
      (
        _exec: InspectorExec,
        _options: {
          hostId: string
          sessionId: string
        },
      ) => {
        const next = calls.shift()
        if (!next) throw new Error('unexpected extra probe')
        return next
      },
    )
    let active = {
      hostId: TARGET.hostId,
      sessionId: TARGET.sessionId,
    }
    const owner = createInspectorOwner(
      { exec: vi.fn() },
      () => active,
      probeMock,
      { now: () => Date.parse('2026-12-05T00:10:00Z') },
    )
    const controller: GenUiController = createGenUiController()
    expect(
      controller.createSurface(
        createServerResourceSurface(TARGET, labels, 'replay-surface-a'),
      ).ok,
    ).toBe(true)
    const container = document.createElement('div')
    document.body.append(container)
    expect(controller.mount('replay-surface-a', container).ok).toBe(true)
    const memoryNode = container.querySelector('[data-zw-genui-id="memory"]')
    const published: string[] = []
    const binding = owner(
      active,
      'replay-surface-a',
      (phase, lastSuccess, failure) => {
        published.push(phase)
        if (phase === 'ready' && lastSuccess) {
          const projected = projectProbeResult(lastSuccess, labels)
          controller.updateData(
            'replay-surface-a',
            '/readings',
            projected.readings,
          )
          controller.updateData('replay-surface-a', '/status', projected.status)
        } else {
          controller.updateData(
            'replay-surface-a',
            '/status',
            projectPhase(phase, lastSuccess, labels, failure),
          )
        }
      },
    )

    const open = binding.refreshCurrentHost()
    expect(published.at(-1)).toBe('loading')
    first.resolve({
      ok: true,
      result: probe(TARGET.sessionId, 1_796_342_410_000, 512),
    })
    await open
    expect(published.at(-1)).toBe('ready')
    expect(container.textContent).toContain('50')
    expect(container.textContent).toContain('75')
    expect(container.textContent).toContain('2026')
    expect(container.querySelector('[data-zw-genui-id="memory"]')).toBe(
      memoryNode,
    )

    const refreshing = binding.refreshCurrentHost()
    expect(published.at(-1)).toBe('refreshing')
    const merged = binding.refreshCurrentHost()
    expect(merged).toBe(refreshing)
    await Promise.resolve()
    await Promise.resolve()
    expect(probeMock).toHaveBeenCalledTimes(2)
    second.resolve({
      ok: true,
      result: probe(TARGET.sessionId, 1_796_342_430_000, 640),
    })
    await refreshing
    expect(container.textContent).toContain('63')
    expect(container.querySelector('[data-zw-genui-id="memory"]')).toBe(
      memoryNode,
    )

    const failing = binding.refreshCurrentHost()
    third.resolve({ ok: false, reason: 'denied', message: 'denied' })
    await failing
    expect(published.at(-1)).toBe('error')
    expect(container.textContent).toContain('63')
    expect(container.textContent).toContain('Refresh failed')
    expect(container.textContent).toContain('2026')
    expect(container.querySelector('[data-zw-genui-id="memory"]')).toBe(
      memoryNode,
    )

    const late = binding.refreshCurrentHost()
    expect(published.at(-1)).toBe('refreshing')

    active = { hostId: 'fixture-host-b', sessionId: 'fixture-session-b' }
    const bPublished: string[] = []
    const b = owner(active, 'replay-surface-b', phase => {
      bPublished.push(phase)
    })
    expect(bPublished).toEqual(['loading'])
    fourth.resolve({
      ok: true,
      result: probe(TARGET.sessionId, 1_796_342_500_000, 768),
    })
    await late
    expect(published.filter(phase => phase === 'ready')).toHaveLength(2)
    expect(bPublished).toEqual(['loading'])
    expect(container.textContent).toContain('63')
    expect(
      controller.updateData('replay-surface-a', '/readings/memoryPercent', 99)
        .ok,
    ).toBe(true)
    expect(container.textContent).toContain('99')

    binding.dispose()
    b.dispose()
    controller.dispose()
    expect(
      controller.applyMessage({
        version: '1.0',
        updateDataModel: {
          surfaceId: 'replay-surface-a',
          path: '/readings/memoryPercent',
          value: 1,
        },
      }).ok,
    ).toBe(false)
    document.body.replaceChildren()
  })
})
