import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import type {
  LogEntry,
  LogLevelName,
  LogSource,
} from '@/features/app-logs/log-entry'
import { cn } from '@/lib/utils'
import { formatConnectionLogDate } from './connection-log-display'
import { VIRTUAL_ROW_HEIGHT } from './virtual-log-window'

export const LOG_SOURCE_LABEL = {
  connection: 'logs.sourceConnection',
  transfer: 'logs.sourceTransfer',
  app: 'logs.sourceApp',
  session: 'logs.sourceSession',
} as const satisfies Record<LogSource, string>

export const LOG_LEVEL_LABEL = {
  info: 'logs.levelInfo',
  warn: 'logs.levelWarn',
  error: 'logs.levelError',
} as const satisfies Record<Exclude<LogLevelName, null>, string>

export const LOG_LEVEL_VARIANT = {
  info: 'secondary',
  warn: 'outline',
  error: 'destructive',
} as const satisfies Record<
  Exclude<LogLevelName, null>,
  'secondary' | 'outline' | 'destructive'
>

export const LOG_GRID_COLUMNS =
  'grid grid-cols-[96px_minmax(0,1fr)_150px_88px_168px] items-center gap-3'

export function LogEntryRow({
  entry,
  top,
  selected = false,
  onSelect,
}: {
  entry: LogEntry
  top: number
  selected?: boolean
  onSelect?: (entry: LogEntry) => void
}) {
  const { t } = useTranslation()
  const interactive = onSelect !== undefined

  return (
    <div
      data-testid="virtual-log-row"
      data-log-source={entry.source}
      data-log-id={entry.id}
      data-selected={selected ? 'true' : undefined}
      className={cn(
        LOG_GRID_COLUMNS,
        'absolute inset-x-0 border-b border-border/40 px-4 text-sm',
        interactive &&
          'cursor-pointer outline-none hover:bg-accent/50 focus-visible:bg-accent/50',
        selected && 'bg-accent/60',
      )}
      style={{ top, height: VIRTUAL_ROW_HEIGHT }}
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-pressed={interactive ? selected : undefined}
      onClick={interactive ? () => onSelect?.(entry) : undefined}
      onKeyDown={
        interactive
          ? event => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onSelect?.(entry)
              }
            }
          : undefined
      }
    >
      <Badge variant="outline" className="w-fit">
        {t(LOG_SOURCE_LABEL[entry.source])}
      </Badge>
      <span className="truncate text-sm" title={entry.summary}>
        {entry.summary}
      </span>
      <span className="truncate font-mono text-xs text-muted-foreground">
        {entry.sessionId ?? entry.hostId ?? '—'}
      </span>
      <span>
        {entry.level ? (
          <Badge variant={LOG_LEVEL_VARIANT[entry.level]}>
            {t(LOG_LEVEL_LABEL[entry.level])}
          </Badge>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </span>
      <span className="text-xs text-muted-foreground">
        {entry.observedAt === null
          ? t('logs.unknown')
          : formatConnectionLogDate(entry.observedAt)}
      </span>
    </div>
  )
}
