import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  mountDiagnosticCard,
  type DiagnosticCardMount,
} from './diagnostic-card-controller'
import { labelsForDiagnostics } from './diagnostic-labels'
import type { DiagnosticView } from '@/features/inspector/diagnostic'
import type { ResourceTarget } from './server-resource'

interface ServerDiagnosticsPanelProps {
  hostId: string | null
  sessionId: string | null
  hostLabel: string | null
  readActive?: () => { hostId: string; sessionId: string } | null
}

function DiagnosticCard({
  target,
  view,
  readActive,
}: {
  target: ResourceTarget
  view: DiagnosticView
  readActive?: () => { hostId: string; sessionId: string } | null
}) {
  const { t } = useTranslation()
  const hostRef = useRef<HTMLDivElement | null>(null)
  const labels = useMemo(() => labelsForDiagnostics(t), [t])
  const [createError, setCreateError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    setCreateError(null)
    if (!hostRef.current) {
      setCreateError(t('genui.diagnostics.mountFailed'))
      return
    }
    const mount: DiagnosticCardMount | null = mountDiagnosticCard({
      target,
      view,
      labels,
      host: hostRef.current,
      createError: () => setCreateError(t('genui.diagnostics.createFailed')),
      ...(readActive ? { readActive } : {}),
    })
    if (!mount) return
    return () => mount.close()
  }, [attempt, labels, readActive, t, target, view])

  return (
    <div className="mt-3 rounded-md border bg-background p-3">
      {createError ? (
        <div
          className="space-y-2 text-sm"
          role="alert"
          data-testid="genui-diagnostics-error"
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
      <div ref={hostRef} data-testid="genui-diagnostics-card" />
    </div>
  )
}

/** The AI dock's local, model-free process and log diagnostics. */
export function ServerDiagnosticsPanel({
  hostId,
  sessionId,
  hostLabel,
  readActive,
}: ServerDiagnosticsPanelProps) {
  const { t } = useTranslation()
  const [view, setView] = useState<DiagnosticView | null>(null)
  const target = useMemo<ResourceTarget | null>(() => {
    if (!hostId || !sessionId) return null
    return { hostId, sessionId, hostLabel: hostLabel || hostId }
  }, [hostId, hostLabel, sessionId])
  const canRead = target !== null

  return (
    <section
      className="rounded-md border border-dashed p-3"
      data-testid="genui-diagnostics-entry"
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{t('genui.diagnostics.entry')}</p>
          <p className="text-xs text-muted-foreground">
            {canRead
              ? t('genui.diagnostics.entryHint')
              : t('genui.diagnostics.noSession')}
          </p>
        </div>
        <button
          type="button"
          className="rounded border px-2 py-1 text-xs disabled:opacity-50"
          disabled={!canRead || view === 'processes'}
          data-testid="genui-diagnostics-processes"
          onClick={() => setView('processes')}
        >
          {t('genui.diagnostics.openProcesses')}
        </button>
        <button
          type="button"
          className="rounded border px-2 py-1 text-xs disabled:opacity-50"
          disabled={!canRead || view === 'logs'}
          data-testid="genui-diagnostics-logs"
          onClick={() => setView('logs')}
        >
          {t('genui.diagnostics.openLogs')}
        </button>
      </div>
      {view !== null && target !== null ? (
        <>
          {view === 'logs' ? (
            <p
              className="mt-2 text-xs text-muted-foreground"
              data-testid="genui-diagnostics-log-hint"
            >
              {t('genui.diagnostics.logHint')}
            </p>
          ) : null}
          <DiagnosticCard
            key={view + ':' + target.hostId + ':' + target.sessionId}
            target={target}
            view={view}
            readActive={readActive}
          />
        </>
      ) : null}
    </section>
  )
}
