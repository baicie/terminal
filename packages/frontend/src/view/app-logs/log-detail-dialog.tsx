import { useTranslation } from 'react-i18next'
import { DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { ResponsiveDialog } from '@/components/ui/responsive-dialog'
import type { LogEntry } from '@/features/app-logs/log-entry'
import { LogDetailContent } from './log-detail-content'

interface LogDetailDialogProps {
  entry: LogEntry | null
  onClose: () => void
}

export function LogDetailDialog({ entry, onClose }: LogDetailDialogProps) {
  const { t } = useTranslation()
  if (!entry) return null

  return (
    <ResponsiveDialog
      open={entry !== null}
      onOpenChange={open => {
        if (!open) onClose()
      }}
      className="sm:max-w-2xl"
      contentClassName="space-y-4"
      header={
        <>
          <DialogTitle>{t('logs.detailTitle')}</DialogTitle>
          <DialogDescription>{t('logs.detailDescription')}</DialogDescription>
        </>
      }
    >
      <LogDetailContent entry={entry} onClose={onClose} />
    </ResponsiveDialog>
  )
}
