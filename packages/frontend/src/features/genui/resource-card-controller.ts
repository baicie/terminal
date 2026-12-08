import type { GenUiController } from '@zeus-web/genui'
import { createGenUiController } from '@zeus-web/genui'
import { defineGenUiElements } from '@zeus-web/genui/wc'
import { defineCustomElements as defineButtonElements } from '@zeus-web/button/wc'
import type { InspectorBinding } from './inspector-owner'
import { createInspectorOwner } from './inspector-owner'
import type {
  ResourceCommitMeta,
  ResourceLabels,
  ResourceTarget,
} from './server-resource'
import {
  createServerResourceSurface,
  projectPhase,
  projectProbeResult,
} from './server-resource'
import { tauriInspectorExec } from '@/features/inspector/tauri-inspector-exec'
import { runInspectorProbe } from '@/features/inspector/inspector-probe'
import {
  isStale,
  type ProbeResult,
} from '@/features/inspector/server-inspector'
import {
  getLiveResourceState,
  recordLiveRefresh,
  recordLiveTrace,
} from './live-resource'
import { digestResourceSnapshot } from './snapshot-digest'

let surfaceCounter = 0

export interface ResourceCardMount {
  readonly surfaceId: string
  commit(snapshot: ProbeResult, meta?: ResourceCommitMeta): boolean
  refresh(): Promise<void>
  onAction(input: unknown): void
  close(): void
}

export interface ResourceCardMountOptions {
  target: ResourceTarget
  labels: ResourceLabels
  host: HTMLElement
  createError: (message: string) => void
  readActive?: () => { hostId: string; sessionId: string } | null
  /** The live path supplies a stable id; the manual card keeps its counter. */
  surfaceId?: string
  /** A model-owned surface must wait for a snapshot instead of probing on mount. */
  autoRefresh?: boolean
}

/** Mount one resource card and transfer the controller's ownership here. */
export function mountResourceCard(
  options: ResourceCardMountOptions,
): ResourceCardMount | null {
  const { target, labels, host } = options
  defineGenUiElements()
  defineButtonElements()
  let active = true
  let latest: ProbeResult | null = null
  let stale = false
  let binding: InspectorBinding | undefined
  const owner = createInspectorOwner(
    tauriInspectorExec,
    () => {
      if (!active) return null
      if (options.readActive) {
        const current = options.readActive()
        if (current) return current
      }
      return { hostId: target.hostId, sessionId: target.sessionId }
    },
    runInspectorProbe,
  )
  const surfaceId =
    options.surfaceId ??
    'terminal-resource-' + target.sessionId + '-' + (surfaceCounter += 1)
  const controller = createGenUiController({
    onAction: action => void dispatchAction(action),
  })
  const created = controller.createSurface(
    createServerResourceSurface(target, labels, surfaceId),
  )
  if (!created.ok) {
    options.createError('create')
    controller.dispose()
    return null
  }
  const element = document.createElement('zw-genui-surface')
  host.replaceChildren(element)
  ;(
    element as HTMLElement & {
      binding?: { controller: GenUiController; surfaceId: string }
    }
  ).binding = { controller, surfaceId }

  let lastRevision = -1
  const commitSnapshot = (
    snapshot: ProbeResult,
    meta?: ResourceCommitMeta,
  ): boolean => {
    if (meta?.revision !== undefined) {
      if (meta.revision <= lastRevision) return false
      lastRevision = meta.revision
    }
    latest = snapshot
    stale = false
    const projected = projectProbeResult(snapshot, labels, meta)
    const readings = controller.updateData(
      surfaceId,
      '/readings',
      projected.readings,
    )
    const status = controller.updateData(surfaceId, '/status', projected.status)
    if (!readings.ok || !status.ok) return false
    if (meta?.correlationId) element.dataset.correlationId = meta.correlationId
    if (meta?.snapshotDigest) {
      element.dataset.snapshotDigest = meta.snapshotDigest
    }
    return true
  }

  binding = owner(
    { hostId: target.hostId, sessionId: target.sessionId },
    surfaceId,
    (phase, lastSuccess, failure) => {
      if (!active) return
      if (phase === 'ready' && lastSuccess) {
        if (getLiveResourceState()?.surfaceId === surfaceId) {
          void digestResourceSnapshot(lastSuccess)
            .then(digest => {
              recordLiveRefresh(lastSuccess, digest)
            })
            .catch(() => undefined)
        } else {
          commitSnapshot(lastSuccess)
        }
        return
      }
      controller.updateData(
        surfaceId,
        '/status',
        projectPhase(phase, lastSuccess, labels, failure),
      )
    },
  )
  const start =
    options.autoRefresh === false
      ? null
      : setTimeout(() => {
          if (active) void binding?.refreshCurrentHost()
        }, 0)
  const staleTimer = setInterval(() => {
    if (!active || latest === null) return
    const nextStale = isStale(latest, Date.now())
    if (nextStale === stale) return
    stale = nextStale
    controller.updateData(
      surfaceId,
      '/status/text',
      nextStale ? labels.stale : labels.ready,
    )
  }, 1_000)

  return {
    surfaceId,
    commit: commitSnapshot,
    refresh: () => (binding ? binding.refreshCurrentHost() : Promise.resolve()),
    onAction: input => dispatchAction(input),
    close: () => {
      active = false
      if (start !== null) clearTimeout(start)
      clearInterval(staleTimer)
      binding?.dispose()
      ;(element as HTMLElement & { binding?: unknown }).binding = null
      controller.dispose()
      element.remove()
    },
  }

  function dispatchAction(input: unknown): void {
    const live = getLiveResourceState()
    if (live?.surfaceId === surfaceId && isRefreshAction(input)) {
      recordLiveTrace({
        type: 'action.refresh',
        correlationId: live.identity.correlationId,
        surfaceId,
        requestId: live.identity.requestId,
      })
    }
    if (binding) void binding.onAction(input)
  }
}

function isRefreshAction(input: unknown): boolean {
  if (input === null || typeof input !== 'object') return false
  const action = (input as { action?: unknown }).action
  return (
    action !== null &&
    typeof action === 'object' &&
    (action as { name?: unknown }).name === 'refresh_inspector'
  )
}
