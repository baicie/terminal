import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  mountResourceCard,
  type ResourceCardMount,
} from './resource-card-controller'
import { labelsFor } from './resource-labels'
import type { ResourceLabels, ResourceTarget } from './server-resource'

interface ServerResourcePanelProps {
  hostId: string | null
  sessionId: string | null
  hostLabel: string | null
  /** Reads the current active SSH target rather than a stale tab snapshot. */
  readActive?: () => { hostId: string; sessionId: string } | null
}

interface ServerResourceCardProps {
  target: ResourceTarget
  labels: ResourceLabels
  onClose: () => void
  readActive?: () => { hostId: string; sessionId: string } | null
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
  const readActiveRef = useRef(readActive)
  readActiveRef.current = readActive
  const hasReadActive = readActive !== undefined
  const readActiveStable = useCallback(
    () => readActiveRef.current?.() ?? null,
    [],
  )

  useEffect(() => {
    setCreateError(null)
    if (!hostRef.current) {
      setCreateError(t('genui.resource.mountFailed'))
      return
    }
    const mount: ResourceCardMount | null = mountResourceCard({
      target,
      labels,
      host: hostRef.current,
      createError: () => setCreateError(t('genui.resource.createFailed')),
      ...(hasReadActive ? { readActive: readActiveStable } : {}),
    })
    if (!mount) return
    return () => mount.close()
  }, [target, labels, attempt, hasReadActive, readActiveStable, t])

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
      ) : null}
      <div ref={hostRef} />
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
  const [open, setOpen] = useState(false)
  const currentTarget = hostId && sessionId ? hostId + ':' + sessionId : null
  const labels = useMemo(() => labelsFor(t), [t])
  const target = useMemo<ResourceTarget | null>(() => {
    if (hostId === null || sessionId === null) return null
    return { hostId, sessionId, hostLabel: hostLabel || hostId }
  }, [hostId, hostLabel, sessionId])
  const canRead = Boolean(hostId && sessionId)
  /*
   * The card follows the active SSH target.
   *
   * It used to remember the target it was opened for (`openTarget === currentTarget`),
   * so switching tabs closed the card and the user had to open it again on every
   * host. The owner already refuses a stale probe and re-reads the active session at
   * execution time, so keeping the card open is safe: the `key` below remounts it for
   * the new target and the old controller is disposed with the old surface.
   *
   * When there is no SSH target the card cannot render at all; `canRead` gates the
   * button and the card, and the next connection opens on demand.
   */
  const cardOpen = open && canRead && target !== null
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
          disabled={!canRead || cardOpen}
          onClick={() => setOpen(true)}
        >
          {t('genui.resource.open')}
        </button>
      </div>
      {cardOpen && target !== null ? (
        <div className="mt-3">
          <ServerResourceCard
            key={currentTarget}
            target={target}
            labels={labels}
            onClose={() => setOpen(false)}
            readActive={readActive}
          />
        </div>
      ) : null}
    </section>
  )
}
