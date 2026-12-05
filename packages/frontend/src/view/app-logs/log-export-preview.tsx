import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import type { ProjectedLogEntry } from '@/features/app-logs/log-export'
import { logEntryKey, type LogEntry } from '@/features/app-logs/log-entry'
import { LOG_SOURCE_LABEL } from './log-entry-row'

interface LogExportPreviewProps {
  snapshot: readonly LogEntry[]
  projected: readonly ProjectedLogEntry[]
  selectedKeys: ReadonlySet<string>
  hideIdentifiers: boolean
  hidePaths: boolean
  onToggle: (key: string, checked: boolean) => void
  onSelectAll: () => void
  onSelectNone: () => void
  onHideIdentifiersChange: (checked: boolean) => void
  onHidePathsChange: (checked: boolean) => void
}

export function LogExportPreview({
  snapshot,
  projected,
  selectedKeys,
  hideIdentifiers,
  hidePaths,
  onToggle,
  onSelectAll,
  onSelectNone,
  onHideIdentifiersChange,
  onHidePathsChange,
}: LogExportPreviewProps) {
  const { t } = useTranslation()
  const selectedCount = snapshot.filter(entry =>
    selectedKeys.has(logEntryKey(entry)),
  ).length
  const allSelected = snapshot.length > 0 && selectedCount === snapshot.length

  return (
    <>
      <div className="flex flex-wrap items-center gap-4">
        <Label
          htmlFor="log-export-hide-identifiers"
          className="gap-2 font-normal"
        >
          <Checkbox
            id="log-export-hide-identifiers"
            checked={hideIdentifiers}
            onCheckedChange={checked =>
              onHideIdentifiersChange(checked === true)
            }
          />
          {t('logs.hideIdentifiers')}
        </Label>
        <Label htmlFor="log-export-hide-paths" className="gap-2 font-normal">
          <Checkbox
            id="log-export-hide-paths"
            checked={hidePaths}
            onCheckedChange={checked => onHidePathsChange(checked === true)}
          />
          {t('logs.hidePaths')}
        </Label>
        <div className="ml-auto flex items-center gap-2">
          <Button size="sm" variant="ghost" onClick={onSelectAll}>
            {t('logs.selectAll')}
          </Button>
          <Button size="sm" variant="ghost" onClick={onSelectNone}>
            {t('logs.selectNone')}
          </Button>
        </div>
      </div>

      <div className="max-h-64 overflow-auto rounded-md border">
        {snapshot.map((entry, index) => {
          const key = logEntryKey(entry)
          const id = `log-export-${index}`
          return (
            <div
              key={key}
              className="flex items-start gap-2 border-b p-2 last:border-b-0"
            >
              <Checkbox
                id={id}
                checked={selectedKeys.has(key)}
                onCheckedChange={checked => onToggle(key, checked === true)}
              />
              <Label
                htmlFor={id}
                className="flex-1 cursor-pointer flex-col items-start gap-0.5 font-normal"
              >
                <span className="text-[11px] text-muted-foreground">
                  {t(LOG_SOURCE_LABEL[entry.source])}
                </span>
                <span className="line-clamp-2 break-words">
                  {projected[index].summary}
                </span>
              </Label>
            </div>
          )
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        {t('logs.exportSelectionCount', {
          selected: selectedCount,
          total: snapshot.length,
        })}
        {!allSelected && selectedCount > 0
          ? ` · ${t('logs.exportPartial')}`
          : ''}
      </p>
    </>
  )
}
