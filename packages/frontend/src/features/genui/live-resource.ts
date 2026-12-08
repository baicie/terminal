/**
 * The host-owned bridge between one model tool run and the live resource card.
 *
 * The model never receives a host/session/command. This module records the active
 * owner, gives each surface one generation/revision, and drops a result at the
 * commit point if the owner or surface moved while the probe was in flight.
 */

import { useAppStore } from '@/store/app'
import { sessionIdForTab } from '@/features/terminal/services/terminal-session-ids'
import type { ProbeResult } from '@/features/inspector/server-inspector'
import type { ResourceTarget } from './server-resource'
import {
  recordLiveTrace,
  resetLiveTraceForTests,
} from './live-trace'

export {
  getLiveTrace,
  recordLiveTrace,
  type LiveTraceEvent,
} from './live-trace'

export interface ResourceOwner {
  readonly hostId: string
  readonly tabId: string
  readonly backendSessionId: string
  readonly generation: number
}

export interface RequestIdentity {
  readonly owner: ResourceOwner
  readonly requestId: string
  readonly correlationId: string
  readonly surfaceId: string
  readonly revision: number
  readonly snapshotDigest: string
}

export interface LiveResourceState {
  readonly surfaceId: string
  readonly owner: ResourceOwner
  readonly target: ResourceTarget
  readonly snapshot: ProbeResult
  readonly identity: RequestIdentity
}

export interface LiveSurfaceCommit {
  (snapshot: ProbeResult, identity: RequestIdentity): boolean
}

export interface LiveSurfaceHandle {
  readonly commit: LiveSurfaceCommit
  readonly refresh: () => Promise<void>
  readonly dispose: () => void
}

export interface LiveSurfaceView {
  readonly surfaceId: string
  readonly owner: ResourceOwner
  readonly alive: boolean
  readonly revision: number
}

interface RegisteredSurface {
  readonly surfaceId: string
  readonly owner: ResourceOwner
  readonly handle: LiveSurfaceHandle
  alive: boolean
  revision: number
}

let generation = 0
let lastOwnerKey = ''
let stored: LiveResourceState | null = null
let surface: RegisteredSurface | null = null
let correlationCounter = 0
const listeners = new Set<() => void>()

export function sameOwner(a: ResourceOwner, b: ResourceOwner): boolean {
  return (
    a.hostId === b.hostId &&
    a.tabId === b.tabId &&
    a.backendSessionId === b.backendSessionId &&
    a.generation === b.generation
  )
}

/**
 * Read the active SSH owner. A tab or backend-session change increments the
 * generation even when the host id happens to be the same.
 */
export function readActiveResourceOwner(): ResourceOwner | null {
  const state = useAppStore.getState()
  const tab = state.tabs.find(item => item.id === state.activeTabId)
  if (!tab?.hostId) return null
  const backendSessionId = sessionIdForTab(tab.id)
  if (!backendSessionId) return null
  const key = `${tab.id}:${backendSessionId}`
  if (key !== lastOwnerKey) {
    lastOwnerKey = key
    generation += 1
  }
  return {
    hostId: tab.hostId,
    tabId: tab.id,
    backendSessionId,
    generation,
  }
}

/** A disconnect/close invalidates the current generation before any cancel. */
export function invalidateResourceOwner(reason: string): void {
  generation += 1
  lastOwnerKey = ''
  if (surface) {
    surface.alive = false
    recordLiveTrace({
      type: 'dispose',
      correlationId: stored?.identity.correlationId ?? 'dispose',
      surfaceId: surface.surfaceId,
      reason,
    })
    surface = null
  }
  stored = null
  notify()
}

export function liveSurfaceId(owner: ResourceOwner): string {
  return `terminal-resource-live-${owner.backendSessionId}`
}

export function nextLiveCorrelationId(requestId: string): string {
  correlationCounter += 1
  return `live:${requestId}:${correlationCounter}`
}

export function registerLiveSurface(
  surfaceId: string,
  owner: ResourceOwner,
  handle: LiveSurfaceHandle,
): () => void {
  surface?.handle.dispose()
  surface = { surfaceId, owner, handle, alive: true, revision: 0 }
  stored = null
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('zeus:live-resource-surface'))
  }
  notify()
  return () => {
    if (surface?.surfaceId !== surfaceId) return
    surface.alive = false
    recordLiveTrace({
      type: 'dispose',
      correlationId: stored?.identity.correlationId ?? 'dispose',
      surfaceId,
      reason: 'surface disposed',
    })
    surface = null
    stored = null
    notify()
  }
}

export function readLiveSurface(surfaceId: string): LiveSurfaceView | null {
  if (!surface || surface.surfaceId !== surfaceId) return null
  return {
    surfaceId: surface.surfaceId,
    owner: surface.owner,
    alive: surface.alive,
    revision: surface.revision,
  }
}

/**
 * Commit one real snapshot at the only point where identity can be checked.
 *
 * The return value is deliberate: a false answer means the probe result exists but
 * must not reach any DOM, and the caller must not report success to the model.
 */
export function publishLiveResource(
  identity: RequestIdentity,
  target: ResourceTarget,
  snapshot: ProbeResult,
  digest: string,
): boolean {
  const active = readActiveResourceOwner()
  const current = surface
  const accepted =
    active !== null &&
    sameOwner(active, identity.owner) &&
    current !== null &&
    current.alive &&
    current.surfaceId === identity.surfaceId &&
    sameOwner(current.owner, identity.owner) &&
    identity.revision > current.revision

  if (!accepted || current === null) {
    recordLiveTrace({
      type: 'result.dropped',
      correlationId: identity.correlationId,
      requestId: identity.requestId,
      surfaceId: identity.surfaceId,
      reason: 'stale-owner',
    })
    return false
  }

  const committed = current.handle.commit(snapshot, identity)
  recordLiveTrace({
    type: 'surface.commit',
    correlationId: identity.correlationId,
    surfaceId: identity.surfaceId,
    revision: identity.revision,
    snapshotDigest: digest,
    schemaValid: committed,
  })
  if (!committed) return false

  current.revision = identity.revision
  stored = {
    surfaceId: identity.surfaceId,
    owner: identity.owner,
    target,
    snapshot,
    identity,
  }
  notify()
  return true
}

/** Commit a manual refresh at the same revision boundary as a model probe. */
export function recordLiveRefresh(
  snapshot: ProbeResult,
  digest: string,
): boolean {
  const active = readActiveResourceOwner()
  const current = surface
  const previous = stored
  const accepted =
    active !== null &&
    previous !== null &&
    current !== null &&
    current.alive &&
    current.surfaceId === previous.surfaceId &&
    sameOwner(active, previous.owner) &&
    sameOwner(current.owner, previous.owner) &&
    snapshot.hostId === previous.target.hostId &&
    snapshot.sessionId === previous.target.sessionId
  if (!accepted || current === null || previous === null) return false
  const revision = current.revision + 1
  const identity: RequestIdentity = {
    ...previous.identity,
    revision,
    snapshotDigest: digest,
  }
  if (!current.handle.commit(snapshot, identity)) return false
  current.revision = revision
  stored = { ...previous, snapshot, identity }
  recordLiveTrace({
    type: 'surface.commit',
    correlationId: identity.correlationId,
    surfaceId: current.surfaceId,
    revision,
    snapshotDigest: digest,
    schemaValid: true,
  })
  notify()
  return true
}

export function getLiveResourceState(): LiveResourceState | null {
  return stored
}

export function subscribeLiveResource(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function __resetLiveResourceForTests(): void {
  generation = 0
  lastOwnerKey = ''
  stored = null
  surface = null
  correlationCounter = 0
  resetLiveTraceForTests()
}

function notify(): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      // A broken subscriber must not stop the commit or the other listeners.
    }
  }
}
