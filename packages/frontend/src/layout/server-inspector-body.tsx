/**
 * The Inspector's body: states, metrics, provenance and gaps.
 *
 * Split out of `server-inspector-view.tsx` for the source-size limit. The panel
 * keeps ownership of the probe lifecycle; this file only renders what the
 * lifecycle produced.
 */

import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import type { ProbeResult } from '@/features/inspector/server-inspector'
import { InspectorMetrics } from './server-inspector-metrics'

export interface InspectorError {
  reason: string
  message: string
}

interface ServerInspectorBodyProps {
  hasSession: boolean
  running: boolean
  error: InspectorError | null
  result: ProbeResult | null
  stale: boolean
}

export function ServerInspectorBody({
  hasSession,
  running,
  error,
  result,
  stale,
}: ServerInspectorBodyProps) {
  const { t } = useTranslation()

  return (
    <div className="space-y-3 p-3">
      {/*
        A local terminal has a session id and no host. Requiring both is what
        tells the user why an inspector opened over a local tab has nothing to
        read.
      */}
      {!hasSession && (
        <p className="text-sm text-muted-foreground" data-testid="inspector-no-session">
          {t('inspector.noSession')}
        </p>
      )}

      {running && (
        <p className="text-sm text-muted-foreground" data-testid="inspector-running">
          {t('inspector.running')}
        </p>
      )}

      {error && (
        <div className="space-y-1" data-testid="inspector-error">
          <Badge variant="destructive">{error.reason}</Badge>
          <p className="text-sm text-destructive" role="alert">
            {error.message}
          </p>
        </div>
      )}

      {error && result && (
        <p className="text-xs text-muted-foreground">
          {t('inspector.previousReading')}
        </p>
      )}

      {result && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant={stale ? 'destructive' : 'secondary'}
              data-testid={stale ? 'inspector-stale-badge' : 'inspector-age'}
            >
              {stale
                ? t('inspector.stale')
                : t('inspector.observedAt', {
                    time: new Date(result.observedAt).toLocaleTimeString(),
                  })}
            </Badge>
          </div>

          <InspectorMetrics result={result} />

          {result.notes.length > 0 && (
            <ul className="list-disc pl-4 text-xs text-muted-foreground">
              {result.notes.map(note => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}

          <Separator />
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">
              {t('inspector.source')}
            </p>
            <pre className="max-h-24 overflow-auto rounded bg-muted p-2 text-xs whitespace-pre-wrap">
              {result.source.join('\n')}
            </pre>
          </div>
        </>
      )}
    </div>
  )
}
