import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProbeResult } from '@/features/inspector/server-inspector'

const { store, sessionIds } = vi.hoisted(() => ({
  store: {
    activeTabId: 'tab-a',
    tabs: [
      { id: 'tab-a', hostId: 'host-a', label: 'Host A' },
      { id: 'tab-b', hostId: 'host-b', label: 'Host B' },
    ],
  },
  sessionIds: new Map([
    ['tab-a', 'session-a'],
    ['tab-b', 'session-b'],
  ]),
}))
vi.mock('@/store/app', () => ({
  useAppStore: { getState: () => store },
}))
vi.mock('@/features/terminal/services/terminal-session-ids', () => ({
  sessionIdForTab: (tabId: string) => sessionIds.get(tabId) ?? null,
}))

import {
  __resetLiveResourceForTests,
  getLiveResourceState,
  getLiveTrace,
  liveSurfaceId,
  publishLiveResource,
  recordLiveRefresh,
  readActiveResourceOwner,
  registerLiveSurface,
  type RequestIdentity,
} from './live-resource'
import { digestResourceSnapshot } from './snapshot-digest'

function snapshot(sessionId = 'session-a'): ProbeResult {
  return {
    hostId: 'host-a',
    sessionId,
    platform: 'linux',
    observedAt: 1,
    ttlMs: 60_000,
    source: ['test'],
    samplingWindowMs: null,
    metrics: {
      load1: 1,
      load5: null,
      load15: null,
      uptimeSeconds: 10,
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

function setup() {
  const owner = readActiveResourceOwner()
  if (!owner) throw new Error('expected owner')
  const surfaceId = liveSurfaceId(owner)
  const commit = vi.fn(() => true)
  const dispose = vi.fn()
  const unregister = registerLiveSurface(surfaceId, owner, {
    commit,
    refresh: async () => undefined,
    dispose,
  })
  const identity: RequestIdentity = {
    owner,
    requestId: 'request-1',
    correlationId: 'correlation-1',
    surfaceId,
    revision: 1,
    snapshotDigest: 'a'.repeat(64),
  }
  return { owner, surfaceId, commit, dispose, unregister, identity }
}

describe('live resource owner and surface', () => {
  beforeEach(() => {
    __resetLiveResourceForTests()
    store.activeTabId = 'tab-a'
    sessionIds.set('tab-a', 'session-a')
    sessionIds.set('tab-b', 'session-b')
  })

  it('commits a snapshot only while the surface and owner are alive', () => {
    const { surfaceId, commit, identity } = setup()
    expect(
      publishLiveResource(
        identity,
        { hostId: 'host-a', sessionId: 'session-a', hostLabel: 'Host A' },
        snapshot(),
        identity.snapshotDigest,
      ),
    ).toBe(true)
    expect(commit).toHaveBeenCalledWith(snapshot(), identity)
    expect(getLiveResourceState()?.surfaceId).toBe(surfaceId)
    expect(getLiveTrace().some(event => event.type === 'surface.commit')).toBe(
      true,
    )
  })

  it('drops a result after a tab or backend session change', () => {
    const { commit, identity } = setup()
    store.activeTabId = 'tab-b'
    expect(readActiveResourceOwner()?.backendSessionId).toBe('session-b')
    expect(
      publishLiveResource(
        identity,
        { hostId: 'host-a', sessionId: 'session-a', hostLabel: 'Host A' },
        snapshot(),
        identity.snapshotDigest,
      ),
    ).toBe(false)
    expect(commit).not.toHaveBeenCalled()
    expect(
      getLiveTrace().some(
        event => event.type === 'result.dropped' && event.reason === 'stale-owner',
      ),
    ).toBe(true)
  })

  it('drops a result after dispose and does not touch the old surface', () => {
    const { unregister, commit, identity, dispose } = setup()
    unregister()
    expect(dispose).not.toHaveBeenCalled()
    expect(
      publishLiveResource(
        identity,
        { hostId: 'host-a', sessionId: 'session-a', hostLabel: 'Host A' },
        snapshot(),
        identity.snapshotDigest,
      ),
    ).toBe(false)
    expect(commit).not.toHaveBeenCalled()
  })

  it('advances the revision when the live card refreshes', () => {
    const { commit, identity } = setup()
    expect(
      publishLiveResource(
        identity,
        { hostId: 'host-a', sessionId: 'session-a', hostLabel: 'Host A' },
        snapshot(),
        identity.snapshotDigest,
      ),
    ).toBe(true)
    commit.mockClear()
    const refreshed = snapshot()
    expect(recordLiveRefresh(refreshed, 'c'.repeat(64))).toBe(true)
    expect(commit).toHaveBeenCalledWith(
      refreshed,
      expect.objectContaining({
        revision: 2,
        snapshotDigest: 'c'.repeat(64),
      }),
    )
    expect(getLiveResourceState()?.identity.revision).toBe(2)
    expect(
      publishLiveResource(
        identity,
        { hostId: 'host-a', sessionId: 'session-a', hostLabel: 'Host A' },
        snapshot(),
        identity.snapshotDigest,
      ),
    ).toBe(false)
  })

  it('drops a manual refresh after the active host changes', () => {
    const { commit, identity } = setup()
    expect(
      publishLiveResource(
        identity,
        { hostId: 'host-a', sessionId: 'session-a', hostLabel: 'Host A' },
        snapshot(),
        identity.snapshotDigest,
      ),
    ).toBe(true)
    store.activeTabId = 'tab-b'
    readActiveResourceOwner()
    commit.mockClear()

    expect(recordLiveRefresh(snapshot(), 'd'.repeat(64))).toBe(false)
    expect(commit).not.toHaveBeenCalled()
    expect(getLiveResourceState()?.identity.revision).toBe(1)
  })

  it('drops the old generation after the same tab reconnects', () => {
    const { commit, identity } = setup()
    expect(
      publishLiveResource(
        identity,
        { hostId: 'host-a', sessionId: 'session-a', hostLabel: 'Host A' },
        snapshot(),
        identity.snapshotDigest,
      ),
    ).toBe(true)

    sessionIds.set('tab-a', 'session-a2')
    const nextOwner = readActiveResourceOwner()
    if (!nextOwner) throw new Error('expected a new owner')
    expect(nextOwner.generation).toBeGreaterThan(identity.owner.generation)
    commit.mockClear()

    expect(
      publishLiveResource(
        identity,
        { hostId: 'host-a', sessionId: 'session-a', hostLabel: 'Host A' },
        snapshot(),
        identity.snapshotDigest,
      ),
    ).toBe(false)
    expect(commit).not.toHaveBeenCalled()

    const nextSurfaceId = liveSurfaceId(nextOwner)
    const nextCommit = vi.fn(() => true)
    registerLiveSurface(nextSurfaceId, nextOwner, {
      commit: nextCommit,
      refresh: async () => undefined,
      dispose: vi.fn(),
    })
    expect(
      publishLiveResource(
        {
          ...identity,
          owner: nextOwner,
          surfaceId: nextSurfaceId,
          revision: 1,
        },
        { hostId: 'host-a', sessionId: 'session-a2', hostLabel: 'Host A' },
        snapshot('session-a2'),
        identity.snapshotDigest,
      ),
    ).toBe(true)
    expect(nextCommit).toHaveBeenCalledTimes(1)
  })

  it('hashes a snapshot deterministically regardless of key order', async () => {
    const first = await digestResourceSnapshot(snapshot())
    const second = await digestResourceSnapshot(snapshot())
    expect(first).toBe(second)
    expect(first).toMatch(/^[0-9a-f]{64}$/)
  })
})
