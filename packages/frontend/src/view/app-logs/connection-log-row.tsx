import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { TableCell, TableRow } from '@/components/ui/table'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { getReadableTerminalError } from '@/features/terminal/utils/readable-error'
import { scrubSecrets } from '@/features/terminal/services/redact-secrets'
import type { ConnectionLogRecord } from '@/service/database/types'
import { cn } from '@/lib/utils'
import {
  ConnectionTypeBadge,
  connectionLogHasError,
  connectionLogIsSuccess,
  formatConnectionDuration,
  formatConnectionLogDate,
} from './connection-log-display'

interface ConnectionLogRowProps {
  log: ConnectionLogRecord
  onToggleSaved: (id: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  selected?: boolean
  onSelect?: (log: ConnectionLogRecord) => void
}

export function ConnectionLogRow({
  log,
  onToggleSaved,
  onDelete,
  selected = false,
  onSelect,
}: ConnectionLogRowProps) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const hasError = connectionLogHasError(log)
  const readableError = scrubSecrets(
    getReadableTerminalError(log.error_message ?? '', t) ||
      log.error_message ||
      '',
  )
  const rawError = log.error_raw ? scrubSecrets(log.error_raw) : null

  return (
    <TableRow
      data-selected={selected ? 'true' : undefined}
      className={cn(
        hasError && 'bg-destructive/5',
        connectionLogIsSuccess(log) && 'bg-success/5',
        onSelect &&
          'cursor-pointer hover:bg-accent/50 focus-visible:bg-accent/50',
        selected && 'bg-accent/60',
      )}
      tabIndex={onSelect ? 0 : undefined}
      onClick={onSelect ? () => onSelect(log) : undefined}
      onKeyDown={
        onSelect
          ? event => {
              if (event.target !== event.currentTarget) return
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onSelect(log)
              }
            }
          : undefined
      }
    >
      <TableCell>
        <ConnectionTypeBadge type={log.connection_type} />
      </TableCell>
      <TableCell>
        <div className="flex flex-col gap-0.5">
          <span className="font-medium text-sm">
            {log.host_name || t('logs.unknown')}
          </span>
          <span className="text-xs text-muted-foreground font-mono">
            {log.host_address || t('logs.unknown')}
          </span>
        </div>
      </TableCell>
      <TableCell className="text-sm font-mono">{log.username ?? '-'}</TableCell>
      <TableCell className="text-sm">
        {formatConnectionLogDate(log.started_at)}
      </TableCell>
      <TableCell className="text-sm">
        {formatConnectionDuration(log.duration_seconds)}
      </TableCell>
      <TableCell>
        {hasError ? (
          <div className="flex flex-col gap-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="text-sm text-destructive truncate max-w-32 block">
                  {readableError}
                </span>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-xs">
                <p className="font-medium">{t('logs.readableError')}</p>
                <p className="text-xs mt-1">{readableError}</p>
              </TooltipContent>
            </Tooltip>

            {rawError && rawError !== readableError && (
              <Button
                variant="ghost"
                size="sm"
                className="h-auto justify-start px-0 text-xs text-muted-foreground hover:bg-transparent hover:text-foreground"
                onClick={event => {
                  event.stopPropagation()
                  setExpanded(previous => !previous)
                }}
              >
                {expanded ? '▲' : '▼'} {t('logs.rawError')}
              </Button>
            )}

            {expanded && rawError && (
              <pre className="text-xs text-muted-foreground bg-muted p-2 rounded mt-1 whitespace-pre-wrap break-all font-mono max-h-24 overflow-auto">
                {rawError}
              </pre>
            )}
          </div>
        ) : (
          <span className="text-sm text-success">{t('logs.ok')}</span>
        )}
      </TableCell>
      <TableCell className="text-right">
        <div className="flex items-center justify-end gap-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                onClick={event => {
                  event.stopPropagation()
                  void onToggleSaved(log.id)
                }}
              >
                <span
                  className={cn(
                    'text-lg',
                    log.is_saved ? 'text-warning' : 'text-muted-foreground',
                  )}
                >
                  ★
                </span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {log.is_saved ? t('logs.unsave') : t('logs.save')}
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-8 text-destructive hover:text-destructive"
                onClick={event => {
                  event.stopPropagation()
                  void onDelete(log.id)
                }}
              >
                <Trash2 className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('common.delete')}</TooltipContent>
          </Tooltip>
        </div>
      </TableCell>
    </TableRow>
  )
}
