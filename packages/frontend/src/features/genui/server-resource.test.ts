import { describe, expect, it } from 'vitest'
import {
  createServerResourceSurface,
  projectPhase,
  projectProbeResult,
  type ResourceLabels,
} from './server-resource'
import type { ProbeResult } from '@/features/inspector/server-inspector'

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

function result(overrides: Partial<ProbeResult> = {}): ProbeResult {
  return {
    hostId: 'host-a',
    sessionId: 'session-a',
    observedAt: 1_796_342_410_000,
    ttlMs: 60_000,
    source: ['uname -s', 'probe'],
    samplingWindowMs: null,
    metrics: {
      load1: 0,
      load5: 0.1,
      load15: 0.2,
      uptimeSeconds: 90_000,
      memoryUsedBytes: 512,
      memoryTotalBytes: 1024,
      diskUsedBytes: 768,
      diskTotalBytes: 1024,
      cpuPercent: null,
      os: 'Linux',
    },
    notes: [],
    ...overrides,
  }
}

describe('terminal resource surface', () => {
  it('builds a real controller payload with the refresh action', () => {
    const payload = createServerResourceSurface(
      { hostId: 'h1', sessionId: 's1', hostLabel: 'prod-a' },
      labels,
      'surface-1',
    )
    expect(payload.surfaceId).toBe('surface-1')
    expect(
      payload.components?.some(
        component =>
          (component as { id?: string }).id === 'refresh' &&
          (component as { action?: unknown }).action !== undefined,
      ),
    ).toBe(true)
  })

  it('keeps null, zero and the real observation time distinct', () => {
    const projected = projectProbeResult(result(), labels)
    expect(projected.readings).toMatchObject({
      memoryPercent: 50,
      diskPercent: 75,
      cpuPercent: null,
      load1: 0,
    })
    expect(projected.status.observedAt).toContain('2026')
    expect(projected.readings.memoryText).toContain('512')
    expect(projected.readings.diskText).toContain('768')
  })

  it('keeps the last observation time in an error status', () => {
    const previous = result()
    const status = projectPhase('error', previous, labels, 'denied')
    expect(status.text).toContain('denied')
    expect(status.observedAt).toContain('2026')
    expect(status.source).toContain('uname -s')
  })
})
