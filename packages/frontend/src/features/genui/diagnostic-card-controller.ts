import type { GenUiController } from '@zeus-web/genui'
import { createGenUiController } from '@zeus-web/genui'
import { defineGenUiElements } from '@zeus-web/genui/wc'
import { defineCustomElements as defineButtonElements } from '@zeus-web/button/wc'
import { defineCustomElements as defineDataGridElements } from '@zeus-web/data-grid/wc'
import { tauriInspectorExec } from '@/features/inspector/tauri-inspector-exec'
import { runDiagnosticProbe } from '@/features/inspector/diagnostic-probe'
import type {
  DiagnosticSnapshot,
  DiagnosticView,
} from '@/features/inspector/diagnostic'
import { createInspectorOwner, type InspectorBinding } from './inspector-owner'
import type { DiagnosticCommitMeta, DiagnosticLabels } from './diagnostic-surface'
import {
  createDiagnosticSurface,
  diagnosticSurfaceId,
  projectDiagnosticPhase,
  projectDiagnosticResult,
} from './diagnostic-surface'
import type { ResourceTarget } from './server-resource'

let surfaceCounter = 0

export interface DiagnosticCardMount {
  readonly surfaceId: string
  commit(snapshot: DiagnosticSnapshot, meta?: DiagnosticCommitMeta): boolean
  refresh(): Promise<void>
  onAction(input: unknown): void
  close(): void
}

export interface DiagnosticCardMountOptions {
  target: ResourceTarget
  view: DiagnosticView
  labels: DiagnosticLabels
  host: HTMLElement
  createError: (message: string) => void
  readActive?: () => { hostId: string; sessionId: string } | null
  surfaceId?: string
  autoRefresh?: boolean
}

/** Mount one local, model-free process or log surface. */
export function mountDiagnosticCard(
  options: DiagnosticCardMountOptions,
): DiagnosticCardMount | null {
  const { target, view, labels, host } = options
  defineGenUiElements()
  defineButtonElements()
  defineDataGridElements()
  let active = true
  let binding: InspectorBinding | undefined
  const owner = createInspectorOwner<DiagnosticSnapshot>(
    tauriInspectorExec,
    () => {
      if (!active) return null
      if (options.readActive) {
        const current = options.readActive()
        if (current) return current
      }
      return { hostId: target.hostId, sessionId: target.sessionId }
    },
    (exec, probeOptions) =>
      runDiagnosticProbe(exec, { ...probeOptions, view }),
  )
  const surfaceId =
    options.surfaceId ??
    diagnosticSurfaceId(target, view) + '-' + (surfaceCounter += 1)
  const controller = createGenUiController({
    onAction: action => {
      if (binding) void binding.onAction(action)
    },
  })
  const created = controller.createSurface(
    createDiagnosticSurface(target, view, labels, surfaceId),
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
    snapshot: DiagnosticSnapshot,
    meta?: DiagnosticCommitMeta,
  ): boolean => {
    if (meta?.revision !== undefined) {
      if (meta.revision <= lastRevision) return false
      lastRevision = meta.revision
    }
    const projected = projectDiagnosticResult(snapshot, labels, meta)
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
        commitSnapshot(lastSuccess)
        return
      }
      controller.updateData(
        surfaceId,
        '/status',
        projectDiagnosticPhase(phase, lastSuccess, labels, failure),
      )
    },
  )
  const start =
    options.autoRefresh === false
      ? null
      : setTimeout(() => {
          if (active) void binding?.refreshCurrentHost()
        }, 0)

  return {
    surfaceId,
    commit: commitSnapshot,
    refresh: () => (binding ? binding.refreshCurrentHost() : Promise.resolve()),
    onAction: input => {
      if (binding) void binding.onAction(input)
    },
    close: () => {
      active = false
      if (start !== null) clearTimeout(start)
      binding?.dispose()
      ;(element as HTMLElement & { binding?: unknown }).binding = null
      controller.dispose()
      element.remove()
    },
  }
}
