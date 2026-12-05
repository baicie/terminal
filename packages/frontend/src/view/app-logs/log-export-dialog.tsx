import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { toast } from '@/components/ui/sonner'
import { ResponsiveDialog } from '@/components/ui/responsive-dialog'
import { logEntryKey, type LogEntry } from '@/features/app-logs/log-entry'
import {
  buildLogExportLines,
  projectLogEntry,
} from '@/features/app-logs/log-export'
import {
  tauriLogExportFileService,
  writeLogExport,
  type LogExportFileService,
} from '@/features/app-logs/log-export-file'
import { LogExportPreview } from './log-export-preview'

interface LogExportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  snapshot: readonly LogEntry[]
  requireExplicitSelection?: boolean
  scopeLabel: string
  fileService?: LogExportFileService
}

export function LogExportDialog({
  open,
  onOpenChange,
  snapshot,
  requireExplicitSelection = false,
  scopeLabel,
  fileService = tauriLogExportFileService,
}: LogExportDialogProps) {
  const { t } = useTranslation()
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(
    () =>
      new Set(
        requireExplicitSelection
          ? []
          : snapshot.map(entry => logEntryKey(entry)),
      ),
  )
  const [hideIdentifiers, setHideIdentifiers] = useState(false)
  const [hidePaths, setHidePaths] = useState(false)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort()
      return
    }
    setSelectedKeys(
      new Set(
        requireExplicitSelection
          ? []
          : snapshot.map(entry => logEntryKey(entry)),
      ),
    )
    setHideIdentifiers(false)
    setHidePaths(false)
    setProgress(0)
  }, [open, snapshot, requireExplicitSelection])

  useEffect(() => () => abortRef.current?.abort(), [])

  const projected = useMemo(
    () =>
      snapshot.map(entry =>
        projectLogEntry(entry, { hideIdentifiers, hidePaths }),
      ),
    [snapshot, hideIdentifiers, hidePaths],
  )
  const selectedCount = snapshot.filter(entry =>
    selectedKeys.has(logEntryKey(entry)),
  ).length
  if (!open) return null

  const toggle = (key: string, checked: boolean) => {
    setSelectedKeys(previous => {
      const next = new Set(previous)
      if (checked) next.add(key)
      else next.delete(key)
      return next
    })
  }

  const startExport = async () => {
    if (selectedCount === 0) return
    const { lines, count } = buildLogExportLines(snapshot, selectedKeys, {
      hideIdentifiers,
      hidePaths,
    })
    if (count === 0) return

    const controller = new AbortController()
    abortRef.current = controller
    setBusy(true)
    setProgress(0)
    try {
      const result = await writeLogExport({
        lines,
        fileService,
        signal: controller.signal,
        onProgress: (written, total) =>
          setProgress(total === 0 ? 0 : written / total),
      })
      if (result.status === 'saved') {
        toast.success(t('logs.exported', { count: result.count }))
        onOpenChange(false)
      } else if (controller.signal.aborted) {
        toast.info(t('logs.exportCancelled'))
      }
    } catch (error) {
      console.error('Log export failed:', error)
      toast.error(t('logs.exportFailed'))
    } finally {
      setBusy(false)
      abortRef.current = null
    }
  }

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      className="sm:max-w-2xl"
      contentClassName="space-y-4"
      header={
        <>
          <DialogTitle>{t('logs.exportTitle')}</DialogTitle>
          <DialogDescription>
            {t('logs.exportDescription', {
              scope: scopeLabel,
              count: snapshot.length,
            })}
          </DialogDescription>
        </>
      }
      footer={
        <>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            {t('common.cancel')}
          </Button>
          {busy && (
            <Button variant="outline" onClick={() => abortRef.current?.abort()}>
              {t('logs.cancelExport')}
            </Button>
          )}
          <Button
            onClick={() => void startExport()}
            disabled={busy || selectedCount === 0}
          >
            {busy
              ? t('logs.exporting', { percent: Math.round(progress * 100) })
              : t('logs.exportSelected', { count: selectedCount })}
          </Button>
        </>
      }
    >
      {requireExplicitSelection && (
        <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-xs text-muted-foreground">
          {t('logs.exportSessionWarning')}
        </p>
      )}

      <LogExportPreview
        snapshot={snapshot}
        projected={projected}
        selectedKeys={selectedKeys}
        hideIdentifiers={hideIdentifiers}
        hidePaths={hidePaths}
        onToggle={toggle}
        onSelectAll={() =>
          setSelectedKeys(new Set(snapshot.map(entry => logEntryKey(entry))))
        }
        onSelectNone={() => setSelectedKeys(new Set())}
        onHideIdentifiersChange={setHideIdentifiers}
        onHidePathsChange={setHidePaths}
      />
    </ResponsiveDialog>
  )
}
