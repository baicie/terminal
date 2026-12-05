import type { TransferRecord } from '@/store/transfer-queue'
import type { LogEntry, LogLevelName } from './log-entry'

function statusLabel(status: TransferRecord['status']): string {
  switch (status) {
    case 'done':
      return 'completed'
    case 'error':
      return 'failed'
    case 'cancelled':
      return 'cancelled'
    case 'queued':
      return 'queued'
    case 'running':
      return 'running'
  }
}

function levelFor(status: TransferRecord['status']): LogLevelName {
  if (status === 'error') return 'error'
  if (status === 'cancelled') return 'warn'
  return 'info'
}

/**
 * One queue record is one attempt. The id is the queue's transfer id, never the
 * file name or path: two hosts uploading `config.json`, or a retry of the same
 * failed file, must stay separate rows.
 */
export function transferRecordToLogEntry(record: TransferRecord): LogEntry {
  const kind = record.kind === 'upload' ? 'Upload' : 'Download'
  const bytes =
    record.bytesTotal > 0
      ? `${record.bytesDone}/${record.bytesTotal} bytes`
      : `${record.bytesDone} bytes`
  return {
    source: 'transfer',
    id: record.id,
    observedAt: Number.isFinite(record.startedAt) ? record.startedAt : null,
    hostId: null,
    sessionId: record.sessionId,
    level: levelFor(record.status),
    // Paths stay out of the list summary; the detail view can reveal them later.
    summary: `${kind} ${record.name} · ${statusLabel(record.status)} · ${bytes}`,
    paths: [...new Set([record.localPath, record.remotePath])].filter(Boolean),
    detail: record.message ?? null,
  }
}

export function transferRecordsToLogEntries(
  records: readonly TransferRecord[],
): LogEntry[] {
  return records.map(transferRecordToLogEntry)
}
