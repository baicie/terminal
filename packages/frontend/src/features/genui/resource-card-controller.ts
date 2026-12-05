import type { GenUiController } from '@zeus-web/genui'
import { createGenUiController } from '@zeus-web/genui'
import { defineGenUiElements } from '@zeus-web/genui/wc'
import { defineCustomElements as defineButtonElements } from '@zeus-web/button/wc'
import type { InspectorBinding } from './inspector-owner'
import { createInspectorOwner } from './inspector-owner'
import type { ResourceLabels, ResourceTarget } from './server-resource'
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

let surfaceCounter = 0

export interface ResourceCardMount {
  readonly surfaceId: string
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
    'terminal-resource-' + target.sessionId + '-' + (surfaceCounter += 1)
  const controller = createGenUiController({
    onAction: action => {
      if (binding) void binding.onAction(action)
    },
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

  binding = owner(
    { hostId: target.hostId, sessionId: target.sessionId },
    surfaceId,
    (phase, lastSuccess, failure) => {
      if (!active) return
      if (phase === 'ready' && lastSuccess) {
        latest = lastSuccess
        stale = false
        const projected = projectProbeResult(lastSuccess, labels)
        controller.updateData(surfaceId, '/readings', projected.readings)
        controller.updateData(surfaceId, '/status', projected.status)
        return
      }
      controller.updateData(
        surfaceId,
        '/status',
        projectPhase(phase, lastSuccess, labels, failure),
      )
    },
  )
  const start = setTimeout(() => {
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
    refresh: () => (binding ? binding.refreshCurrentHost() : Promise.resolve()),
    onAction: input => {
      if (binding) void binding.onAction(input)
    },
    close: () => {
      active = false
      clearTimeout(start)
      clearInterval(staleTimer)
      binding?.dispose()
      ;(element as HTMLElement & { binding?: unknown }).binding = null
      controller.dispose()
      element.remove()
    },
  }
}
