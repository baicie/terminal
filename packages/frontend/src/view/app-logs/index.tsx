import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  ViewContainer,
  ViewContent,
  ViewHeader,
} from '@/components/view-container'
import {
  connectionLogToEntry,
  logEntryKey,
  mergeLogEntries,
  type LogEntry,
} from '@/features/app-logs/log-entry'
import {
  useAppLogEntries,
  useTransferLogEntries,
} from '@/features/app-logs/use-log-sources'
import {
  clearConnectionLogs,
  deleteConnectionLog,
  getConnectionLogsPage,
  toggleConnectionLogSaved,
} from '@/service/database'
import type { ConnectionLogCursor } from '@/service/database'
import type { ConnectionLogRecord } from '@/service/database/types'
import { toast } from '@/components/ui/sonner'
import { useIsMobile } from '@/hooks/use-breakpoint'
import { cn } from '@/lib/utils'
import { ConnectionLogsTable } from './connection-logs-table'
import { LogDetailDialog } from './log-detail-dialog'
import { LogDetailPanel } from './log-detail-panel'
import { LogSourceTabs, type LogSourceView } from './log-source-tabs'
import { LogsToolbar } from './logs-toolbar'
import { SessionLogsPanel } from './session-logs-panel'
import { VirtualLogList } from './virtual-log-list'
const LogsView: React.FC = () => {
  const { t } = useTranslation()
  const [source, setSource] = useState<LogSourceView>('connection')
  const [logs, setLogs] = useState<ConnectionLogRecord[]>([])
  const [nextCursor, setNextCursor] = useState<ConnectionLogCursor | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [selectedEntry, setSelectedEntry] = useState<LogEntry | null>(null)
  const isMobile = useIsMobile()
  const loadingMoreRef = useRef(false)
  const transferEntries = useTransferLogEntries()
  const appEntries = useAppLogEntries()
  const connectionEntries = useMemo(
    () => logs.map(connectionLogToEntry),
    [logs],
  )
  const mergedEntries = useMemo(
    () => mergeLogEntries([connectionEntries, transferEntries, appEntries]),
    [connectionEntries, transferEntries, appEntries],
  )
  const activeEntries =
    source === 'transfer'
      ? transferEntries
      : source === 'app'
        ? appEntries
        : source === 'session'
          ? []
          : source === 'connection'
            ? connectionEntries
            : mergedEntries
  useEffect(() => {
    void loadFirstPage()
  }, [])
  useEffect(() => {
    setSelectedEntry(null)
  }, [source])
  const loadFirstPage = async () => {
    setLoading(true)
    setLoadError(false)
    try {
      const page = await getConnectionLogsPage()
      setLogs(page.items)
      setNextCursor(page.nextCursor)
    } catch (error) {
      console.error('Failed to load logs:', error)
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }
  const loadMore = async () => {
    if (!nextCursor || loadingMoreRef.current) return
    loadingMoreRef.current = true
    setLoadingMore(true)
    setLoadError(false)
    try {
      const page = await getConnectionLogsPage({ cursor: nextCursor })
      setLogs(previous => {
        const seen = new Set(previous.map(log => log.id))
        return [...previous, ...page.items.filter(log => !seen.has(log.id))]
      })
      setNextCursor(page.nextCursor)
    } catch (error) {
      console.error('Failed to load more logs:', error)
      setLoadError(true)
    } finally {
      loadingMoreRef.current = false
      setLoadingMore(false)
    }
  }

  const handleClear = async () => {
    try {
      await clearConnectionLogs()
      await loadFirstPage()
      setSelectedEntry(null)
      toast.success(t('common.success'))
    } catch (_error) {
      toast.error(t('common.error'))
    }
  }

  const handleToggleSaved = async (id: string) => {
    try {
      await toggleConnectionLogSaved(id)
      setLogs(previous =>
        previous.map(log =>
          log.id === id
            ? { ...log, is_saved: log.is_saved === 1 ? 0 : 1 }
            : log,
        ),
      )
    } catch (_error) {
      toast.error(t('common.error'))
    }
  }

  const handleDelete = async (id: string) => {
    try {
      await deleteConnectionLog(id)
      const remaining = logs.filter(log => log.id !== id)
      setLogs(remaining)
      if (selectedEntry?.source === 'connection' && selectedEntry.id === id) {
        setSelectedEntry(null)
      }
      if (remaining.length === 0 && nextCursor) void loadMore()
      toast.success(t('common.success'))
    } catch (_error) {
      toast.error(t('common.error'))
    }
  }
  const canClear = source === 'connection' || source === 'all'
  const showInitialLoading =
    source === 'connection'
      ? loading
      : source === 'all' && loading && activeEntries.length === 0
  const showInitialError =
    source === 'connection'
      ? loadError && logs.length === 0
      : source === 'all' && loadError && activeEntries.length === 0
  const coverage =
    source === 'transfer'
      ? t('logs.transferCoverage')
      : source === 'app'
        ? t('logs.appCoverage')
        : null
  const emptyLabel =
    source === 'transfer'
      ? t('logs.noTransferLogs')
      : source === 'app'
        ? t('logs.noAppLogs')
        : t('logs.noLogs')
  const exportScope =
    source === 'connection'
      ? t('logs.sourceConnection')
      : source === 'transfer'
        ? t('logs.sourceTransfer')
        : source === 'app'
          ? t('logs.sourceApp')
          : t('logs.sourceAll')
  const detailOpen = !isMobile && selectedEntry !== null

  return (
    <ViewContainer>
      <LogsToolbar
        canClear={canClear}
        onClear={handleClear}
        exportEntries={activeEntries}
        exportScope={exportScope}
        showExport={source !== 'session'}
      />

      <ViewContent className={cn('relative p-0', detailOpen && 'pr-[25rem]')}>
        <ViewHeader
          title={t('logs.title')}
          description={t('logs.description')}
          className="px-6 pt-6"
        />
        <div className="px-6 pt-4">
          <LogSourceTabs value={source} onValueChange={setSource} />
        </div>

        {source === 'session' ? (
          <div className="px-6 pb-6">
            <SessionLogsPanel />
          </div>
        ) : source === 'connection' ? (
          <ScrollArea className="h-[calc(100vh-270px)]">
            {showInitialLoading ? (
              <div className="flex items-center justify-center h-64 text-muted-foreground">
                {t('common.loading')}
              </div>
            ) : showInitialError ? (
              <div
                role="alert"
                className="flex flex-col items-center justify-center gap-3 h-64 text-muted-foreground"
              >
                <span>{t('logs.loadFailed')}</span>
                <Button size="sm" variant="outline" onClick={loadFirstPage}>
                  {t('logs.retry')}
                </Button>
              </div>
            ) : logs.length === 0 ? (
              <div className="flex items-center justify-center h-64 text-muted-foreground">
                {t('logs.noLogs')}
              </div>
            ) : (
              <div className="px-6 pb-6">
                <ConnectionLogsTable
                  logs={logs}
                  hasMore={nextCursor !== null}
                  loadingMore={loadingMore}
                  loadError={loadError}
                  onToggleSaved={handleToggleSaved}
                  onDelete={handleDelete}
                  onLoadMore={nextCursor ? loadMore : loadFirstPage}
                  selectedId={
                    selectedEntry?.source === 'connection'
                      ? selectedEntry.id
                      : null
                  }
                  onSelect={log => setSelectedEntry(connectionLogToEntry(log))}
                />
              </div>
            )}
          </ScrollArea>
        ) : (
          <div className="px-6 pb-6">
            {coverage && (
              <p className="mb-3 text-xs text-muted-foreground">{coverage}</p>
            )}
            {showInitialLoading ? (
              <div className="flex items-center justify-center h-64 text-muted-foreground">
                {t('common.loading')}
              </div>
            ) : showInitialError ? (
              <div
                role="alert"
                className="flex flex-col items-center justify-center gap-3 h-64 text-muted-foreground"
              >
                <span>{t('logs.loadFailed')}</span>
                <Button size="sm" variant="outline" onClick={loadFirstPage}>
                  {t('logs.retry')}
                </Button>
              </div>
            ) : activeEntries.length === 0 ? (
              <div className="flex items-center justify-center h-64 text-muted-foreground">
                {emptyLabel}
              </div>
            ) : (
              <VirtualLogList
                entries={activeEntries}
                hasMore={source === 'all' && nextCursor !== null}
                loadingMore={loadingMore}
                loadError={source === 'all' && loadError}
                onLoadMore={nextCursor ? loadMore : loadFirstPage}
                selectedKey={selectedEntry ? logEntryKey(selectedEntry) : null}
                onSelect={setSelectedEntry}
              />
            )}
          </div>
        )}
      </ViewContent>
      {detailOpen && selectedEntry && (
        <div className="absolute right-4 top-40 bottom-4 w-96">
          <LogDetailPanel
            entry={selectedEntry}
            onClose={() => setSelectedEntry(null)}
          />
        </div>
      )}
      {isMobile && (
        <LogDetailDialog
          entry={selectedEntry}
          onClose={() => setSelectedEntry(null)}
        />
      )}
    </ViewContainer>
  )
}

export default LogsView
