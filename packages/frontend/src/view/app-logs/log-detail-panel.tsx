import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { LogEntry } from '@/features/app-logs/log-entry'
import { LogDetailContent } from './log-detail-content'

export function LogDetailPanel({
  entry,
  onClose,
}: {
  entry: LogEntry
  onClose: () => void
}) {
  const { t } = useTranslation()

  return (
    <aside
      className="flex min-h-0 w-96 shrink-0 flex-col rounded-lg border bg-card"
      data-testid="log-detail-panel"
    >
      <div className="flex items-center justify-between border-b p-4">
        <div>
          <h2 className="text-sm font-medium">{t('logs.detailTitle')}</h2>
          <p className="text-xs text-muted-foreground">
            {t('logs.detailDescription')}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label={t('common.close')}
          data-testid="log-detail-close"
        >
          <X />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 p-4">
        <LogDetailContent entry={entry} onClose={onClose} />
      </div>
    </aside>
  )
}
