import { beforeEach, describe, expect, it, vi } from 'vitest'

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
  inspectActiveServerForTool,
} from './resource-tool'

const result = {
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
  },
  notes: [],
}

describe('the resource tool reads the active host, never a model-named one', () => {
  beforeEach(() => {
    runInspectorProbe.mockReset()
    store.activeTabId = 'tab-a'
    store.tabs = [{ id: 'tab-a', hostId: 'host-a', label: 'Host A' }]
  })

  it('passes the host and session the app holds to the real probe', async () => {
    runInspectorProbe.mockResolvedValue({ ok: true, result })
    const output = await inspectActiveServerForTool({
      toolCallId: 'call-1',
      requestId: 'run-1',
    })
    expect(runInspectorProbe).toHaveBeenCalledWith(
      {},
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
    expect(output.text).toContain('uptime: 1h')
  })

  it('reads the tab active at execution time, not the one captured earlier', async () => {
    const before = activeResourceTarget()
    store.activeTabId = 'tab-b'
    store.tabs = [
      ...store.tabs,
      { id: 'tab-b', hostId: 'host-b', label: 'Host B' },
    ]
    const after = activeResourceTarget()
    expect(before?.hostId).toBe('host-a')
    expect(after?.hostId).toBe('host-b')
  })

  it('refuses when no SSH session is active instead of guessing one', async () => {
    store.activeTabId = 'local'
    store.tabs = [
      { id: 'local', hostId: null as unknown as string, label: 'Local' },
    ]
    const output = await inspectActiveServerForTool({
      toolCallId: 'call-1',
      requestId: 'run-1',
    })
    expect(runInspectorProbe).not.toHaveBeenCalled()
    expect(output).toEqual({
      ok: false,
      reason: 'No SSH host is active, so there is no server to inspect.',
    })
  })

  it('reports a failed probe without fabricating numbers', async () => {
    runInspectorProbe.mockResolvedValue({
      ok: false,
      reason: 'timeout',
      message: 'The model did not answer in time.',
    })
    const output = await inspectActiveServerForTool({
      toolCallId: 'call-1',
      requestId: 'run-1',
    })
    expect(output).toEqual({
      ok: false,
      reason: 'The model did not answer in time.',
    })
  })
})
