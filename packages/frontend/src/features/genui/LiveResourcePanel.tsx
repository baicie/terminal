import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { mountResourceCard } from './resource-card-controller'
import { labelsFor } from './resource-labels'
import {
  getLiveResourceState,
  liveSurfaceId,
  readActiveResourceOwner,
  registerLiveSurface,
  subscribeLiveResource,
} from './live-resource'
import type { ResourceTarget } from './server-resource'

interface LiveResourcePanelProps {
  hostId: string | null
  sessionId: string | null
  hostLabel: string | null
  readActive?: () => { hostId: string; sessionId: string } | null
}

/**
 * The model-owned resource surface.
 *
 * It is mounted before the model can call the tool, but stays invisible until a
 * validated snapshot is committed. The card's controller is the same one the
 * manual entry uses; there is no second renderer or second owner store.
 */
export function LiveResourcePanel({
  hostId,
  sessionId,
  hostLabel,
  readActive,
}: LiveResourcePanelProps) {
  const { t } = useTranslation()
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [record, setRecord] = useState(() => getLiveResourceState())
  const [createError, setCreateError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const readActiveRef = useRef(readActive)
  readActiveRef.current = readActive
  const hasReadActive = readActive !== undefined
  const readActiveStable = useCallback(
    () => readActiveRef.current?.() ?? null,
    [],
  )
  const labels = useMemo(() => labelsFor(t), [t])
  const target = useMemo<ResourceTarget | null>(
    () =>
      hostId && sessionId
        ? { hostId, sessionId, hostLabel: hostLabel || hostId }
        : null,
    [hostId, hostLabel, sessionId],
  )
  const surfaceId = target ? liveSurfaceIdFromTarget(target) : null
  const visible = record !== null && record.surfaceId === surfaceId
  const showPanel = visible || createError !== null

  useEffect(() => subscribeLiveResource(() => setRecord(getLiveResourceState())), [])

  useEffect(() => {
    if (!target || !surfaceId) return
    setCreateError(null)
    if (!hostRef.current) {
      setCreateError(t('genui.resource.mountFailed'))
      return
    }
    const owner = readActiveResourceOwner()
    if (!owner) return
    const mount = mountResourceCard({
      target,
      labels,
      host: hostRef.current,
      surfaceId,
      autoRefresh: false,
      createError: () => setCreateError(t('genui.resource.createFailed')),
      ...(hasReadActive ? { readActive: readActiveStable } : {}),
    })
    if (!mount) return
    const unregister = registerLiveSurface(surfaceId, owner, {
      commit: (snapshot, identity) =>
        mount.commit(snapshot, {
          correlationId: identity.correlationId,
          snapshotDigest: identity.snapshotDigest,
          revision: identity.revision,
          sourceLabel: labels.source + ': live SSH probe',
        }),
      refresh: mount.refresh,
      dispose: mount.close,
    })
    const current = getLiveResourceState()
    if (current?.surfaceId === surfaceId) {
      mount.commit(current.snapshot, {
        correlationId: current.identity.correlationId,
        snapshotDigest: current.identity.snapshotDigest,
        revision: current.identity.revision,
        sourceLabel: labels.source + ': live SSH probe',
      })
    }
    return () => {
      unregister()
      mount.close()
    }
  }, [
    attempt,
    hasReadActive,
    labels,
    readActiveStable,
    surfaceId,
    t,
    target,
  ])

  if (!target || !surfaceId) return null
  return (
    <section
      className={showPanel ? 'rounded-md border bg-background p-3' : 'hidden'}
      data-testid="genui-live-resource"
      data-surface-id={surfaceId}
      data-correlation-id={visible ? record?.identity.correlationId ?? '' : ''}
      data-snapshot-digest={visible ? record?.identity.snapshotDigest ?? '' : ''}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium">
            {t('genui.resource.liveTitle')}
          </p>
          <p className="text-xs text-muted-foreground">
            {t('genui.resource.liveHint')}
          </p>
        </div>
        <span className="text-xs text-muted-foreground">{target.hostLabel}</span>
      </div>
      {createError ? (
        <div
          className="space-y-2 text-sm"
          role="alert"
          data-testid="genui-live-resource-create-error"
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
      ) : null}
      <div ref={hostRef} />
    </section>
  )
}

function liveSurfaceIdFromTarget(target: ResourceTarget): string {
  return liveSurfaceId({
    hostId: target.hostId,
    tabId: '',
    backendSessionId: target.sessionId,
    generation: 0,
  })
}
