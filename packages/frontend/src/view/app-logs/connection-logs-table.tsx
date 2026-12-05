import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { ConnectionLogRecord } from '@/service/database/types'
import { ConnectionLogRow } from './connection-log-row'

interface ConnectionLogsTableProps {
  logs: readonly ConnectionLogRecord[]
  hasMore: boolean
  loadingMore: boolean
  loadError: boolean
  onToggleSaved: (id: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onLoadMore: () => void
  selectedId?: string | null
  onSelect?: (log: ConnectionLogRecord) => void
}

export function ConnectionLogsTable({
  logs,
  hasMore,
  loadingMore,
  loadError,
  onToggleSaved,
  onDelete,
  onLoadMore,
  selectedId = null,
  onSelect,
}: ConnectionLogsTableProps) {
  const { t } = useTranslation()

  return (
    <Card className="overflow-hidden">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-20">{t('logs.tableType')}</TableHead>
            <TableHead>{t('logs.tableHost')}</TableHead>
            <TableHead>{t('logs.tableUser')}</TableHead>
            <TableHead>{t('logs.tableStarted')}</TableHead>
            <TableHead className="w-20">{t('logs.tableDuration')}</TableHead>
            <TableHead className="w-32">{t('logs.tableError')}</TableHead>
            <TableHead className="w-24 text-right">
              {t('common.actions')}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {logs.map(log => (
            <ConnectionLogRow
              key={log.id}
              log={log}
              onToggleSaved={onToggleSaved}
              onDelete={onDelete}
              selected={selectedId === log.id}
              onSelect={onSelect}
            />
          ))}
        </TableBody>
      </Table>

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
    </Card>
  )
}
