import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/sonner'
import type { LogEntry } from '@/features/app-logs/log-entry'
import { projectLogEntry } from '@/features/app-logs/log-export'
import { LOG_LEVEL_LABEL, LOG_SOURCE_LABEL } from './log-entry-row'
import { formatConnectionLogDate } from './connection-log-display'

export function LogDetailContent({
  entry,
  onClose,
}: {
  entry: LogEntry
  onClose: () => void
}) {
  const { t } = useTranslation()
  const projected = projectLogEntry(entry)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(projected, null, 2))
      toast.success(t('logs.copied'))
    } catch (error) {
      console.error('Copy log detail failed:', error)
      toast.error(t('logs.copyFailed'))
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
        <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-2 text-sm">
          <dt className="text-muted-foreground">{t('logs.tableSource')}</dt>
          <dd>{t(LOG_SOURCE_LABEL[projected.source])}</dd>
          <dt className="text-muted-foreground">{t('logs.tableTime')}</dt>
          <dd>
            {projected.observedAt === null
              ? t('logs.unknown')
              : formatConnectionLogDate(projected.observedAt)}
          </dd>
          <dt className="text-muted-foreground">{t('logs.detailHost')}</dt>
          <dd className="break-all">
            {projected.hostName ?? projected.hostId ?? t('logs.unknown')}
          </dd>
          <dt className="text-muted-foreground">{t('logs.detailUser')}</dt>
          <dd className="break-all">
            {projected.username ?? t('logs.unknown')}
          </dd>
          <dt className="text-muted-foreground">{t('logs.detailSession')}</dt>
          <dd className="break-all font-mono text-xs">
            {projected.sessionId ?? t('logs.unknown')}
          </dd>
          <dt className="text-muted-foreground">{t('logs.tableLevel')}</dt>
          <dd>{projected.level ? t(LOG_LEVEL_LABEL[projected.level]) : '—'}</dd>
        </dl>

        {projected.paths.length > 0 && (
          <div className="space-y-1">
            <p className="text-sm font-medium">{t('logs.detailPaths')}</p>
            {projected.paths.map(path => (
              <code
                key={path}
                className="block break-all rounded bg-muted p-2 font-mono text-xs"
              >
                {path}
              </code>
            ))}
          </div>
        )}

        <pre
          data-testid="log-detail-summary"
          className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/40 p-3 font-mono text-xs"
        >
          {projected.summary}
        </pre>
        {projected.detail && (
          <div className="space-y-1">
            <p className="text-sm font-medium">{t('logs.detailBody')}</p>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/40 p-3 font-mono text-xs">
              {projected.detail}
            </pre>
          </div>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t pt-3">
        <Button variant="outline" onClick={onClose}>
          {t('common.close')}
        </Button>
        <Button onClick={() => void copy()}>{t('logs.copy')}</Button>
      </div>
    </div>
  )
}
