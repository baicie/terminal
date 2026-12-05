import { Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { ViewToolbar } from '@/components/view-container'
import type { LogEntry } from '@/features/app-logs/log-entry'
import { LogExportButton } from './log-export-button'

interface LogsToolbarProps {
  canClear: boolean
  onClear: () => Promise<void>
  exportEntries: readonly LogEntry[]
  exportScope: string
  showExport?: boolean
}

export function LogsToolbar({
  canClear,
  onClear,
  exportEntries,
  exportScope,
  showExport = true,
}: LogsToolbarProps) {
  const { t } = useTranslation()

  return (
    <ViewToolbar>
      {canClear && (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button size="sm" variant="outline">
              <Trash2 className="size-4 mr-1" data-icon="inline-start" />
              {t('common.clear')}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('logs.clearTitle')}</AlertDialogTitle>
              <AlertDialogDescription>
                {t('logs.clearDescription')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction onClick={() => void onClear()}>
                {t('logs.clearConfirm')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      {showExport && (
        <LogExportButton entries={exportEntries} scopeLabel={exportScope} />
      )}
    </ViewToolbar>
  )
}
