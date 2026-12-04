import type { GenUiController } from '@zeus-web/genui'
import { createGenUiController } from '@zeus-web/genui'
import { defineGenUiElements } from '@zeus-web/genui/wc'
import { defineCustomElements as defineButtonElements } from '@zeus-web/button/wc'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { InspectorBinding } from './inspector-owner'
import { createInspectorOwner } from './inspector-owner'
import {
  createServerResourceSurface,
  projectPhase,
  projectProbeResult,
  type ResourceLabels,
  type ResourceTarget,
} from './server-resource'
import { tauriInspectorExec } from '@/features/inspector/tauri-inspector-exec'
import { runInspectorProbe } from '@/features/inspector/inspector-probe'
import {
  isStale,
  type ProbeResult,
} from '@/features/inspector/server-inspector'

let surfaceCounter = 0

interface ServerResourcePanelProps {
  hostId: string | null
  sessionId: string | null
  hostLabel: string | null
  /**
   * Reads the current active SSH target. Supplied by the host so a card does not
   * keep trusting the tab it happened to mount under.
   */
  readActive?: () => { hostId: string; sessionId: string } | null
}

interface ServerResourceCardProps {
  target: ResourceTarget
  labels: ResourceLabels
  onClose: () => void
  readActive?: () => { hostId: string; sessionId: string } | null
}

function labelsFor(t: (key: string) => string): ResourceLabels {
  return {
    title: t('genui.resource.title'),
    memory: t('inspector.memory'),
    disk: t('inspector.disk'),
    cpu: t('inspector.cpu'),
    load1: t('genui.resource.load1'),
    memoryDetail: t('genui.resource.memoryDetail'),
    diskDetail: t('genui.resource.diskDetail'),
    uptime: t('inspector.uptime'),
    observedAt: t('genui.resource.observedAt'),
    source: t('inspector.source'),
    refresh: t('common.refresh'),
    loading: t('genui.resource.loading'),
    refreshing: t('genui.resource.refreshing'),
    ready: t('genui.resource.ready'),
    stale: t('genui.resource.stale'),
    notCollected: t('genui.resource.notCollected'),
    failure: t('genui.resource.failure'),
  }
}

function ServerResourceCard({
  target,
  labels,
  onClose,
  readActive,
}: ServerResourceCardProps) {
  const { t } = useTranslation()
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [createError, setCreateError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const { hostId, sessionId } = target

  useEffect(() => {
    setCreateError(null)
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
        if (readActive) {
          const current = readActive()
          if (current) return current
        }
        return { hostId, sessionId }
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
      setCreateError(t('genui.resource.createFailed'))
      controller.dispose()
      return
    }
    if (!hostRef.current) {
      setCreateError(t('genui.resource.mountFailed'))
      controller.dispose()
      return
    }
    const element = document.createElement('zw-genui-surface')
    hostRef.current.replaceChildren(element)
    ;(
      element as HTMLElement & {
        binding?: { controller: GenUiController; surfaceId: string }
      }
    ).binding = { controller, surfaceId }

    binding = owner(
      { hostId, sessionId },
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

    return () => {
      active = false
      clearTimeout(start)
      clearInterval(staleTimer)
      binding?.dispose()
      ;(element as HTMLElement & { binding?: unknown }).binding = null
      controller.dispose()
      element.remove()
    }
  }, [target, hostId, sessionId, labels, attempt, readActive, t])

  return (
    <section
      className="rounded-md border bg-background p-3"
      data-testid="genui-resource-card"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          {t('genui.resource.localResult')}
        </span>
        <button
          type="button"
          className="text-xs text-muted-foreground underline-offset-2 hover:underline"
          onClick={onClose}
        >
          {t('genui.resource.close')}
        </button>
      </div>
      {createError ? (
        <div
          className="space-y-2 text-sm"
          role="alert"
          data-testid="genui-resource-create-error"
        >
          <p className="text-destructive">{createError}</p>
          <button
            type="button"
            className="rounded border px-2 py-1 text-xs"
            onClick={() => setAttempt(value => value + 1)}
          >
            {t('common.retry')}
          </button>
        </div>
      ) : (
        <div ref={hostRef} />
      )}
    </section>
  )
}

export function ServerResourcePanel({
  hostId,
  sessionId,
  hostLabel,
  readActive,
}: ServerResourcePanelProps) {
  const { t } = useTranslation()
  const [openTarget, setOpenTarget] = useState<string | null>(null)
  const currentTarget = hostId && sessionId ? hostId + ':' + sessionId : null
  const labels = useMemo(() => labelsFor(t), [t])
  const target = useMemo<ResourceTarget | null>(() => {
    if (hostId === null || sessionId === null) return null
    return {
      hostId,
      sessionId,
      hostLabel: hostLabel || hostId,
    }
  }, [hostId, hostLabel, sessionId])
  const canRead = Boolean(hostId && sessionId)
  const open = canRead && openTarget === currentTarget
  return (
    <section
      className="rounded-md border border-dashed p-3"
      data-testid="genui-resource-entry"
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{t('genui.resource.entry')}</p>
          <p className="text-xs text-muted-foreground">
            {canRead
              ? t('genui.resource.entryHint')
              : t('genui.resource.noSession')}
          </p>
        </div>
        <button
          type="button"
          className="rounded border px-2 py-1 text-xs disabled:opacity-50"
          disabled={!canRead || open}
          onClick={() => setOpenTarget(currentTarget)}
        >
          {t('genui.resource.open')}
        </button>
      </div>
      {open && target !== null ? (
        <div className="mt-3">
          <ServerResourceCard
            key={currentTarget}
            target={target}
            labels={labels}
            onClose={() => setOpenTarget(null)}
            readActive={readActive}
          />
        </div>
      ) : null}
    </section>
  )
}
