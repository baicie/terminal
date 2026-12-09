import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProbeResult } from '@/features/inspector/server-inspector'

const { runInspectorProbe, store } = vi.hoisted(() => ({
  runInspectorProbe: vi.fn(),
  store: {
    activeTabId: 'tab-a',
    tabs: [{ id: 'tab-a', hostId: 'host-a', label: 'Host A' }],
  },
}))
vi.mock('@/features/inspector/inspector-probe', () => ({
  runInspectorProbe,
}))
vi.mock('@/features/inspector/tauri-inspector-exec', () => ({
  tauriInspectorExec: {},
}))
vi.mock('@/store/app', () => ({
  useAppStore: { getState: () => store },
}))
vi.mock('@/features/terminal/services/terminal-session-ids', () => ({
  sessionIdForTab: () => 'backend-a',
}))

import {
  activeResourceTarget,
  createLiveResourceTool,
  type LiveResourceToolDeps,
} from './resource-tool'
import type { LiveSurfaceView, ResourceOwner } from './live-resource'

const owner: ResourceOwner = {
  hostId: 'host-a',
  tabId: 'tab-a',
  backendSessionId: 'backend-a',
  generation: 1,
}
const surface: LiveSurfaceView = {
  surfaceId: 'terminal-resource-live-backend-a',
  owner,
  alive: true,
  revision: 2,
}
const target = { hostId: 'host-a', sessionId: 'backend-a', label: 'Host A' }

function result(): ProbeResult {
  return {
    hostId: 'host-a',
    sessionId: 'backend-a',
    platform: 'linux',
    observedAt: 1_796_342_410_000,
    ttlMs: 60_000,
    source: ['uname -s', 'probe'],
    metricSources: {},
    samplingWindowMs: null,
    metrics: {
      os: 'Linux',
      load1: 1.5,
      load5: 1,
      load15: 0.5,
      uptimeSeconds: 3600,
      memoryUsedBytes: 4 * 1024 ** 3,
      memoryTotalBytes: 8 * 1024 ** 3,
      diskUsedBytes: 50 * 1024 ** 3,
      diskTotalBytes: 100 * 1024 ** 3,
      cpuPercent: null,
    },
    notes: [],
  }
}

const digest = 'a'.repeat(64)

function liveTool(overrides: Partial<LiveResourceToolDeps> = {}) {
  const probe = vi.fn().mockResolvedValue({ ok: true, result: result() })
  const publish = vi.fn(() => true)
  const tool = createLiveResourceTool({
    readOwner: () => owner,
    readSurface: () => surface,
    readTarget: () => target,
    probe,
    exec: { exec: vi.fn() },
    digest: async () => digest,
    publish,
    ...overrides,
  })
  return { tool, probe, publish }
}

describe('the live resource tool binds the active host at execution time', () => {
  beforeEach(() => {
    store.activeTabId = 'tab-a'
    store.tabs = [{ id: 'tab-a', hostId: 'host-a', label: 'Host A' }]
  })

  it('passes the host and backend session the app holds to the real probe', async () => {
    const { tool, probe, publish } = liveTool()
    const output = await tool({
      toolCallId: 'call-1',
      requestId: 'run-1',
      correlationId: 'live:run-1',
      hostBinding: {
        hostId: 'host-a',
        tabId: 'tab-a',
        backendSessionId: 'backend-a',
      },
    })
    expect(probe).toHaveBeenCalledWith(
      { exec: expect.any(Function) },
      {
        hostId: 'host-a',
        sessionId: 'backend-a',
        requestId: 'tool:run-1',
      },
    )
    expect(output.ok).toBe(true)
    if (!output.ok) throw new Error('expected a snapshot')
    expect(output.text).toContain('memory: 50%')
    expect(output.text).toContain('disk: 50%')
    expect(output.identity.revision).toBe(3)
    expect(output.identity.correlationId).toBe('live:run-1')
    expect(output.snapshotDigest).toBe(digest)
    expect(publish).toHaveBeenCalledWith(
      output.identity,
      { hostId: 'host-a', sessionId: 'backend-a', hostLabel: 'Host A' },
      result(),
      digest,
    )
  })

  it('rejects a probe when the approved backend session changed', async () => {
    const { tool, probe } = liveTool()
    const output = await tool({
      toolCallId: 'call-stale',
      requestId: 'run-stale',
      correlationId: 'live:run-stale',
      hostBinding: {
        hostId: 'host-a',
        tabId: 'tab-a',
        backendSessionId: 'backend-b',
      },
    })
    expect(probe).not.toHaveBeenCalled()
    expect(output).toMatchObject({ ok: false, code: 'stale-owner' })
  })

  it('reads the tab active at execution time, not the one captured earlier', () => {
    const before = activeResourceTarget()
    store.activeTabId = 'tab-b'
    store.tabs = [
      ...store.tabs,
      { id: 'tab-b', hostId: 'host-b', label: 'Host B' },
    ]
    expect(before?.hostId).toBe('host-a')
    expect(activeResourceTarget()?.hostId).toBe('host-b')
  })

  it('refuses when no SSH session is active instead of guessing one', async () => {
    const { tool, probe } = liveTool({ readOwner: () => null })
    const output = await tool({
      toolCallId: 'call-1',
      requestId: 'run-1',
      correlationId: 'live:run-1',
      hostBinding: {
        hostId: 'host-a',
        tabId: 'tab-a',
        backendSessionId: 'backend-a',
      },
    })
    expect(probe).not.toHaveBeenCalled()
    expect(output).toMatchObject({ ok: false, code: 'disconnected' })
  })

  it('refuses when the live surface is not mounted', async () => {
    const { tool, probe } = liveTool({ readSurface: () => null })
    const output = await tool({
      toolCallId: 'call-1',
      requestId: 'run-1',
      correlationId: 'live:run-1',
      hostBinding: {
        hostId: 'host-a',
        tabId: 'tab-a',
        backendSessionId: 'backend-a',
      },
    })
    expect(probe).not.toHaveBeenCalled()
    expect(output).toMatchObject({ ok: false, code: 'surface-unavailable' })
  })

  it('drops a result when the owner changed before the commit point', async () => {
    const publish = vi.fn(() => false)
    const { tool } = liveTool({ publish })
    const output = await tool({
      toolCallId: 'call-1',
      requestId: 'run-1',
      correlationId: 'live:run-1',
      hostBinding: {
        hostId: 'host-a',
        tabId: 'tab-a',
        backendSessionId: 'backend-a',
      },
    })
    expect(publish).toHaveBeenCalledTimes(1)
    expect(output).toMatchObject({ ok: false, code: 'stale-owner' })
  })

  it('reports a failed probe without fabricating numbers', async () => {
    const { tool } = liveTool({
      probe: vi.fn().mockResolvedValue({
        ok: false,
        reason: 'timeout',
        message: 'The model did not answer in time.',
      }),
    })
    const output = await tool({
      toolCallId: 'call-1',
      requestId: 'run-1',
      correlationId: 'live:run-1',
      hostBinding: {
        hostId: 'host-a',
        tabId: 'tab-a',
        backendSessionId: 'backend-a',
      },
    })
    expect(output).toEqual({
      ok: false,
      reason: 'The model did not answer in time.',
      code: 'timeout',
      retryable: true,
    })
  })

  it('cancels the probe transport when the run is aborted', async () => {
    const cancel = vi.fn(() => Promise.resolve())
    let resolveProbe:
      | ((value: { ok: true; result: ProbeResult }) => void)
      | undefined
    const probe = vi.fn(
      () =>
        new Promise<{ ok: true; result: ProbeResult }>(resolve => {
          resolveProbe = resolve
        }),
    )
    const { tool } = liveTool({
      probe,
      exec: { exec: vi.fn(), cancel },
    })
    const controller = new AbortController()
    const pending = tool({
      toolCallId: 'call-cancel',
      requestId: 'run-cancel',
      correlationId: 'live:run-cancel',
      signal: controller.signal,
      hostBinding: {
        hostId: 'host-a',
        tabId: 'tab-a',
        backendSessionId: 'backend-a',
      },
    })
    await Promise.resolve()
    controller.abort()
    expect(cancel).toHaveBeenCalledWith('tool:run-cancel')
    resolveProbe?.({ ok: true, result: result() })
    await expect(pending).resolves.toMatchObject({
      ok: false,
      code: 'cancelled',
    })
  })

  it('bounds the tool text by UTF-8 bytes, not UTF-16 length', async () => {
    const long = '中文😀'.repeat(2000)
    const { tool } = liveTool({
      probe: vi.fn().mockResolvedValue({
        ok: true,
        result: { ...result(), source: [long] },
      }),
    })
    const output = await tool({
      toolCallId: 'call-bytes',
      requestId: 'run-bytes',
      correlationId: 'live:run-bytes',
      hostBinding: {
        hostId: 'host-a',
        tabId: 'tab-a',
        backendSessionId: 'backend-a',
      },
    })
    expect(output.ok).toBe(true)
    if (!output.ok) throw new Error('expected a snapshot')
    expect(output.text).toContain(long.slice(0, 1))
    expect(new TextEncoder().encode(output.text).length).toBeLessThanOrEqual(
      4 * 1024,
    )
    expect(output.text.endsWith('\n[truncated]')).toBe(true)
  })
})
