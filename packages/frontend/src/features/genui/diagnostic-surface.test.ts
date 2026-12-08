import { describe, expect, it } from 'vitest'
import type { DiagnosticSnapshot } from '@/features/inspector/diagnostic'
import {
  createDiagnosticSurface,
  diagnosticSurfaceId,
  projectDiagnosticResult,
  type DiagnosticLabels,
} from './diagnostic-surface'

const labels: DiagnosticLabels = {
  title: 'Diagnostics',
  processTitle: 'Processes',
  logTitle: 'Logs',
  pid: 'PID',
  name: 'Process',
  cpu: 'CPU %',
  memory: 'Memory',
  state: 'State',
  observedAt: 'Observed',
  source: 'Source',
  refresh: 'Refresh',
  loading: 'Loading',
  refreshing: 'Refreshing',
  ready: 'Ready',
  failure: 'Failed',
  empty: 'No rows',
  truncated: 'Truncated',
  notCollected: '—',
  unique: 'unique',
}

const target = { hostId: 'h', sessionId: 's', hostLabel: 'Host' }

function snapshot(
  overrides: Partial<DiagnosticSnapshot> = {},
): DiagnosticSnapshot {
  return {
    hostId: 'h',
    sessionId: 's',
    platform: 'linux',
    observedAt: 1_700_000_000_000,
    view: 'processes',
    ttlMs: 60_000,
    source: ['uname -s', 'ps'],
    truncated: false,
    notes: [],
    processes: [
      {
        id: 'process-7',
        pid: 7,
        name: 'worker',
        cpuPercent: 12.5,
        memoryBytes: 2048,
        state: 'S',
      },
    ],
    ...overrides,
  }
}

describe('diagnostic surface', () => {
  it('builds a Table surface for processes and a LogViewer surface for logs', () => {
    const processSurface = createDiagnosticSurface(
      target,
      'processes',
      labels,
      'surface-p',
    )
    const processComponents = (processSurface.components ?? []) as Array<{
      component?: string
    }>
    expect(
      processComponents.some(item => item.component === 'Table'),
    ).toBe(true)
    expect(
      processComponents.some(item => item.component === 'LogViewer'),
    ).toBe(false)

    const logSurface = createDiagnosticSurface(
      target,
      'logs',
      labels,
      'surface-l',
    )
    const logComponents = (logSurface.components ?? []) as Array<{
      component?: string
    }>
    expect(logComponents.some(item => item.component === 'LogViewer')).toBe(
      true,
    )
    expect(logComponents.some(item => item.component === 'Table')).toBe(false)
  })

  it('projects process rows and maps unknown log levels to info', () => {
    const process = projectDiagnosticResult(snapshot(), labels)
    expect(process.readings.processes).toEqual([
      {
        id: 'process-7',
        pid: '7',
        name: 'worker',
        cpu: '12.5',
        memory: '2.0 KiB',
        state: 'S',
      },
    ])

    const logs = projectDiagnosticResult(
      snapshot({
        view: 'logs',
        processes: undefined,
        logs: [
          {
            id: 'log-0',
            timestamp: '2026-12-08T00:00:00Z',
            level: 'unknown',
            text: 'raw message',
          },
        ],
      }),
      labels,
    )
    expect(logs.readings.logs).toEqual([
      {
        id: 'log-0',
        text: '00:00:00 I\nraw message',
        level: 'info',
      },
    ])
  })

  it('groups repeated log messages and sorts by severity then count', () => {
    const repeated = {
      timestamp: '2026-12-08 10:00:00.100',
      level: 'error' as const,
      text: 'E app[1:2] [sys] boom',
      process: 'app',
      subsystem: 'sys',
      message: 'boom',
    }
    const projected = projectDiagnosticResult(
      snapshot({
        view: 'logs',
        processes: undefined,
        logs: [
          { id: 'log-0', ...repeated },
          { id: 'log-1', ...repeated, timestamp: '2026-12-08 10:00:01.200' },
          {
            id: 'log-2',
            timestamp: '2026-12-08 10:00:02.300',
            level: 'info',
            text: 'I app[1:4] [sys] ok',
            process: 'app',
            subsystem: 'sys',
            message: 'ok',
          },
        ],
      }),
      labels,
    )
    expect(projected.readings.logs).toEqual([
      {
        id: 'log-0',
        text: '10:00:00.100 E app ×2\n[sys] boom',
        level: 'error',
      },
      {
        id: 'log-2',
        text: '10:00:02.300 I app\n[sys] ok',
        level: 'info',
      },
    ])
    expect(projected.status.summary).toContain('3 · 2 unique')
    expect(projected.status.summary).toContain('E 2')
    expect(projected.status.summary).toContain('I 1')
  })

  it('uses a stable per-session surface id', () => {
    expect(diagnosticSurfaceId(target, 'processes')).toBe(
      'terminal-diagnostics-processes-s',
    )
  })
})
