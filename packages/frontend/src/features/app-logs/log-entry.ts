import type { ConnectionLogRecord } from '@/service/database/types'

export type LogSource = 'connection' | 'transfer' | 'app' | 'session'
export type LogLevelName = 'info' | 'warn' | 'error' | null

/** The only shape the log view receives. In-memory payloads stay in adapters. */
export interface LogEntry {
  source: LogSource
  id: string
  observedAt: number | null
  hostId: string | null
  sessionId: string | null
  level: LogLevelName
  summary: string
  /** Display-only identity fields. They are never secrets and can be hidden. */
  hostName?: string | null
  username?: string | null
  paths?: readonly string[]
  /** Allowlisted detail text, such as a transfer message or connection error. */
  detail?: string | null
}

export function logEntryKey(entry: Pick<LogEntry, 'source' | 'id'>): string {
  return `${entry.source}:${entry.id}`
}

function observedAtValue(entry: LogEntry): number {
  return entry.observedAt === null ? Number.NEGATIVE_INFINITY : entry.observedAt
}

/**
 * Reverse chronological, with entries lacking a source timestamp last. Ties are
 * broken by `(source, id)` so a merged page cannot reorder between renders.
 */
export function compareLogEntries(left: LogEntry, right: LogEntry): number {
  const leftAt = observedAtValue(left)
  const rightAt = observedAtValue(right)
  if (leftAt !== rightAt) return rightAt - leftAt
  if (left.source !== right.source) {
    return left.source < right.source ? -1 : 1
  }
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
}

export function sortLogEntries(entries: readonly LogEntry[]): LogEntry[] {
  return [...entries].sort(compareLogEntries)
}

/**
 * Merge sources by their stable `(source, id)` key. A later entry for the same
 * key replaces the earlier one instead of creating a second row.
 */
export function mergeLogEntries(
  groups: readonly (readonly LogEntry[])[],
): LogEntry[] {
  const byKey = new Map<string, LogEntry>()
  for (const group of groups) {
    for (const entry of group) {
      byKey.set(logEntryKey(entry), entry)
    }
  }
  return sortLogEntries([...byKey.values()])
}

export function connectionLogToEntry(log: ConnectionLogRecord): LogEntry {
  const host = log.host_name.trim() || log.host_address || 'Unknown host'
  const user = log.username ? ` · ${log.username}` : ''
  const outcome = log.error_message || log.error_raw ? ' · failed' : ''
  return {
    source: 'connection',
    id: log.id,
    observedAt: Number.isFinite(log.started_at) ? log.started_at : null,
    hostId: log.host_id,
    sessionId: null,
    level: outcome ? 'error' : 'info',
    summary: `${log.connection_type.toUpperCase()} ${host}${user}${outcome}`,
    hostName: log.host_name.trim() || log.host_address || null,
    username: log.username,
    detail: log.error_message ?? null,
  }
}
