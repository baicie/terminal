import { act, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/locales'
import type { ProbeResult } from '@/features/inspector/server-inspector'

const { store, sessionIds, runInspectorProbe } = vi.hoisted(() => ({
  store: {
    activeTabId: 'tab-a',
    tabs: [{ id: 'tab-a', hostId: 'host-a', label: 'prod-a' }],
  },
  sessionIds: new Map([['tab-a', 'session-a']]),
  runInspectorProbe: vi.fn(),
}))
vi.mock('@/store/app', () => ({
  useAppStore: { getState: () => store },
}))
vi.mock('@/features/terminal/services/terminal-session-ids', () => ({
  sessionIdForTab: (tabId: string) => sessionIds.get(tabId) ?? null,
}))
vi.mock('@/features/inspector/tauri-inspector-exec', () => ({
  tauriInspectorExec: {
    exec: vi.fn(),
    cancel: vi.fn(() => Promise.resolve()),
  },
}))
vi.mock('@/features/inspector/inspector-probe', () => ({
  runInspectorProbe,
}))

import { LiveResourcePanel } from './LiveResourcePanel'
import {
  __resetLiveResourceForTests,
  liveSurfaceId,
  publishLiveResource,
  readActiveResourceOwner,
} from './live-resource'
import { inspectActiveServerForTool } from './resource-tool'

function result(): ProbeResult {
  return {
    hostId: 'host-a',
    sessionId: 'session-a',
    platform: 'linux',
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
  }
}

describe('the live resource panel commits a model-selected snapshot', () => {
  beforeEach(async () => {
    __resetLiveResourceForTests()
    store.activeTabId = 'tab-a'
    runInspectorProbe.mockReset()
    await i18n.changeLanguage('en')
  })

  it('renders the real snapshot through the existing GenUI card', async () => {
    render(
      <LiveResourcePanel
        hostId="host-a"
        sessionId="session-a"
        hostLabel="prod-a"
        readActive={() => ({ hostId: 'host-a', sessionId: 'session-a' })}
      />,
    )
    const owner = readActiveResourceOwner()
    if (!owner) throw new Error('expected owner')
    const surfaceId = liveSurfaceId(owner)
    const digest = 'b'.repeat(64)
    act(() => {
      expect(
        publishLiveResource(
          {
            owner,
            requestId: 'run-1',
            correlationId: 'live:run-1',
            surfaceId,
            revision: 1,
            snapshotDigest: digest,
          },
          { hostId: 'host-a', sessionId: 'session-a', hostLabel: 'prod-a' },
          result(),
          digest,
        ),
      ).toBe(true)
    })

    await waitFor(() => {
      expect(screen.getByTestId('genui-live-resource').textContent).toContain(
        'prod-a',
      )
    })
    expect(screen.getByTestId('genui-live-resource').textContent).toContain(
      '50',
    )
    expect(
      screen
        .getByTestId('genui-live-resource')
        .getAttribute('data-correlation-id'),
    ).toBe('live:run-1')
    expect(
      screen
        .getByTestId('genui-live-resource')
        .getAttribute('data-snapshot-digest'),
    ).toBe(digest)
  })

  it('executes the real host tool and commits its snapshot to the card', async () => {
    runInspectorProbe.mockResolvedValue({ ok: true, result: result() })
    render(
      <LiveResourcePanel
        hostId="host-a"
        sessionId="session-a"
        hostLabel="prod-a"
        readActive={() => ({ hostId: 'host-a', sessionId: 'session-a' })}
      />,
    )
    const output = await inspectActiveServerForTool({
      toolCallId: 'call-1',
      requestId: 'run-1',
      correlationId: 'live:run-1',
      hostBinding: {
        hostId: 'host-a',
        tabId: 'tab-a',
        backendSessionId: 'session-a',
      },
    })
    expect(output.ok).toBe(true)
    await waitFor(() => {
      expect(screen.getByTestId('genui-live-resource').textContent).toContain(
        'prod-a',
      )
    })
    expect(
      screen
        .getByTestId('genui-live-resource')
        .getAttribute('data-correlation-id'),
    ).toBe('live:run-1')
  })
})
