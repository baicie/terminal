import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { logEntryKey, type LogEntry } from '@/features/app-logs/log-entry'
import { cn } from '@/lib/utils'
import { LogEntryRow, LOG_GRID_COLUMNS } from './log-entry-row'
import {
  VIRTUAL_ROW_HEIGHT,
  VIRTUAL_VIEWPORT_HEIGHT,
  isNearBottom,
  visibleRange,
} from './virtual-log-window'

interface VirtualLogListProps {
  entries: readonly LogEntry[]
  follow?: boolean
  showFollowControls?: boolean
  pausedCount?: number
  onFollowChange?: (follow: boolean) => void
  onResumeFollow?: () => void
  hasMore?: boolean
  loadingMore?: boolean
  loadError?: boolean
  onLoadMore?: () => void
  viewportHeight?: number
  selectedKey?: string | null
  onSelect?: (entry: LogEntry) => void
}

export function VirtualLogList({
  entries,
  follow = false,
  showFollowControls = false,
  pausedCount = 0,
  onFollowChange,
  onResumeFollow,
  hasMore = false,
  loadingMore = false,
  loadError = false,
  onLoadMore,
  viewportHeight = VIRTUAL_VIEWPORT_HEIGHT,
  selectedKey = null,
  onSelect,
}: VirtualLogListProps) {
  const { t } = useTranslation()
  const scrollRef = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const { start, end } = visibleRange(
    scrollTop,
    viewportHeight,
    VIRTUAL_ROW_HEIGHT,
    entries.length,
  )
  const visibleEntries = entries.slice(start, end)
  const lastEntryKey =
    entries.length > 0 ? logEntryKey(entries[entries.length - 1]) : ''

  useEffect(() => {
    if (!follow) return
    const node = scrollRef.current
    if (!node) return
    node.scrollTop = node.scrollHeight
    setScrollTop(node.scrollTop)
  }, [follow, entries.length, lastEntryKey])

  const handleScroll = () => {
    const node = scrollRef.current
    if (!node) return
    setScrollTop(node.scrollTop)
    if (
      follow &&
      !isNearBottom({
        scrollTop: node.scrollTop,
        clientHeight: node.clientHeight,
        scrollHeight: node.scrollHeight,
      })
    ) {
      onFollowChange?.(false)
    }
  }

  const resumeFollow = () => {
    onResumeFollow?.()
    onFollowChange?.(true)
  }

  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      {showFollowControls && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-b px-3 py-2">
          {!follow && pausedCount > 0 && (
            <Button size="sm" onClick={resumeFollow}>
              {t('logs.newEntries', { count: pausedCount })}
            </Button>
          )}
          <Button
            size="sm"
            variant={follow ? 'secondary' : 'outline'}
            aria-pressed={follow}
            onClick={() => {
              if (follow) onFollowChange?.(false)
              else resumeFollow()
            }}
          >
            {follow ? t('logs.following') : t('logs.follow')}
          </Button>
        </div>
      )}

      <div
        className={cn(
          LOG_GRID_COLUMNS,
          'border-b bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground',
        )}
      >
        <span>{t('logs.tableSource')}</span>
        <span>{t('logs.tableSummary')}</span>
        <span>{t('logs.tableTarget')}</span>
        <span>{t('logs.tableLevel')}</span>
        <span>{t('logs.tableTime')}</span>
      </div>

      <div
        ref={scrollRef}
        data-testid="virtual-log-scroll"
        className="overflow-auto"
        style={{ height: viewportHeight }}
        onScroll={handleScroll}
      >
        <div
          className="relative"
          style={{ height: entries.length * VIRTUAL_ROW_HEIGHT }}
        >
          {visibleEntries.map((entry, index) => (
            <LogEntryRow
              key={logEntryKey(entry)}
              entry={entry}
              top={(start + index) * VIRTUAL_ROW_HEIGHT}
              selected={selectedKey === logEntryKey(entry)}
              onSelect={onSelect}
            />
          ))}
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 border-t px-4 py-3 text-sm text-muted-foreground"
        >
          <span>{t('logs.loadFailed')}</span>
          <Button size="sm" variant="outline" onClick={onLoadMore}>
            {t('logs.retry')}
          </Button>
        </div>
      )}

      {hasMore && (
        <div className="flex justify-center border-t p-4">
          <Button
            size="sm"
            variant="outline"
            onClick={onLoadMore}
            disabled={loadingMore}
          >
            {loadingMore ? t('logs.loadingMore') : t('logs.loadMore')}
          </Button>
        </div>
      )}
    </div>
  )
}
