import { Download } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { LogEntry } from '@/features/app-logs/log-entry'
import type { LogExportFileService } from '@/features/app-logs/log-export-file'
import { LogExportDialog } from './log-export-dialog'

interface LogExportButtonProps {
  entries: readonly LogEntry[]
  scopeLabel: string
  requireExplicitSelection?: boolean
  disabled?: boolean
  fileService?: LogExportFileService
}

export function LogExportButton({
  entries,
  scopeLabel,
  requireExplicitSelection = false,
  disabled = false,
  fileService,
}: LogExportButtonProps) {
  const { t } = useTranslation()
  const [request, setRequest] = useState<{
    entries: readonly LogEntry[]
    scopeLabel: string
    requireExplicitSelection: boolean
  } | null>(null)

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || entries.length === 0}
        title={`${scopeLabel} · ${entries.length}`}
        onClick={() =>
          setRequest({
            entries: [...entries],
            scopeLabel,
            requireExplicitSelection,
          })
        }
      >
        <Download className="size-4 mr-1" data-icon="inline-start" />
        {t('logs.exportCount', { count: entries.length })}
      </Button>
      <LogExportDialog
        key={request ? 'open' : 'closed'}
        open={request !== null}
        snapshot={request?.entries ?? []}
        scopeLabel={request?.scopeLabel ?? scopeLabel}
        requireExplicitSelection={
          request?.requireExplicitSelection ?? requireExplicitSelection
        }
        fileService={fileService}
        onOpenChange={open => {
          if (!open) setRequest(null)
        }}
      />
    </>
  )
}
