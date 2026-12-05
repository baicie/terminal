/**
 * Connection Logs CRUD 操作
 */
import { executeQuery, select, selectStrict } from './connection'
import type { ConnectionLogRecord } from './types'

export const CONNECTION_LOGS_PAGE_SIZE = 100

export interface ConnectionLogCursor {
  /** Raw `started_at` value from SQLite; never re-derived from a formatted date. */
  startedAt: number
  id: string
}

export interface ConnectionLogPage {
  items: ConnectionLogRecord[]
  nextCursor: ConnectionLogCursor | null
}

export interface ConnectionLogPageOptions {
  limit?: number
  cursor?: ConnectionLogCursor | null
}

/**
 * Explicit projection instead of `SELECT *`.
 *
 * The list and its details may only receive fields the UI can display. Keeping
 * the allowlist here means a future column (a secret, a raw payload) cannot
 * leak into the log view just by being added to the table.
 */
const CONNECTION_LOG_COLUMNS = [
  'id',
  'host_id',
  'host_name',
  'host_address',
  'username',
  'connection_type',
  'started_at',
  'ended_at',
  'duration_seconds',
  'is_saved',
  'notes',
  'error_message',
  'error_raw',
].join(', ')

export async function addConnectionLog(
  log: Omit<ConnectionLogRecord, 'id'>,
): Promise<string> {
  const id = crypto.randomUUID()
  await executeQuery(
    `INSERT INTO connection_logs (id, host_id, host_name, host_address, username, connection_type, started_at, ended_at, duration_seconds, is_saved, notes, error_message, error_raw)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      log.host_id,
      log.host_name,
      log.host_address,
      log.username,
      log.connection_type,
      log.started_at,
      log.ended_at,
      log.duration_seconds,
      log.is_saved,
      log.notes,
      log.error_message,
      log.error_raw,
    ],
  )
  return id
}

export async function updateConnectionLog(
  id: string,
  updates: Partial<ConnectionLogRecord>,
): Promise<void> {
  const fields: string[] = []
  const values: unknown[] = []

  if (updates.ended_at !== undefined) {
    fields.push('ended_at = ?')
    values.push(updates.ended_at)
  }
  if (updates.duration_seconds !== undefined) {
    fields.push('duration_seconds = ?')
    values.push(updates.duration_seconds)
  }
  if (updates.is_saved !== undefined) {
    fields.push('is_saved = ?')
    values.push(updates.is_saved)
  }
  if (updates.notes !== undefined) {
    fields.push('notes = ?')
    values.push(updates.notes)
  }
  if (updates.error_message !== undefined) {
    fields.push('error_message = ?')
    values.push(updates.error_message)
  }
  if (updates.error_raw !== undefined) {
    fields.push('error_raw = ?')
    values.push(updates.error_raw)
  }

  if (fields.length > 0) {
    values.push(id)
    await executeQuery(
      `UPDATE connection_logs SET ${fields.join(', ')} WHERE id = ?`,
      values,
    )
  }
}

export async function deleteConnectionLog(id: string): Promise<void> {
  await executeQuery('DELETE FROM connection_logs WHERE id = ?', [id])
}

export async function clearConnectionLogs(): Promise<void> {
  await executeQuery('DELETE FROM connection_logs WHERE is_saved = 0')
}

export async function getConnectionLogs(
  limit = 100,
): Promise<ConnectionLogRecord[]> {
  return select<ConnectionLogRecord>(
    'SELECT * FROM connection_logs ORDER BY started_at DESC LIMIT ?',
    [limit],
  )
}

/**
 * Read one keyset page ordered by `(started_at DESC, id DESC)`.
 *
 * `started_at` alone is not unique: two connections can start in the same
 * millisecond, and `LIMIT/OFFSET` or a timestamp-only cursor would then either
 * repeat or skip rows at a page boundary. The cursor keeps the raw values, so
 * the comparison stays exact even when the UI formats the date.
 */
export async function getConnectionLogsPage(
  options: ConnectionLogPageOptions = {},
): Promise<ConnectionLogPage> {
  const limit = options.limit ?? CONNECTION_LOGS_PAGE_SIZE
  const cursor = options.cursor ?? null

  if (!Number.isSafeInteger(limit) || limit <= 0 || limit > 1000) {
    throw new RangeError(
      'connection log page limit must be an integer between 1 and 1000',
    )
  }
  if (cursor) {
    if (!Number.isFinite(cursor.startedAt) || cursor.id === '') {
      throw new TypeError('connection log cursor is invalid')
    }
  }

  const rows = cursor
    ? await selectStrict<ConnectionLogRecord>(
        `SELECT ${CONNECTION_LOG_COLUMNS} FROM connection_logs
         WHERE started_at < ? OR (started_at = ? AND id < ?)
         ORDER BY started_at DESC, id DESC
         LIMIT ?`,
        [cursor.startedAt, cursor.startedAt, cursor.id, limit + 1],
      )
    : await selectStrict<ConnectionLogRecord>(
        `SELECT ${CONNECTION_LOG_COLUMNS} FROM connection_logs
         ORDER BY started_at DESC, id DESC
         LIMIT ?`,
        [limit + 1],
      )

  const items = rows.slice(0, limit)
  const hasMore = rows.length > limit
  const last = items.at(-1)

  return {
    items,
    nextCursor:
      hasMore && last ? { startedAt: last.started_at, id: last.id } : null,
  }
}

export async function getConnectionLogsByHost(
  hostId: string,
): Promise<ConnectionLogRecord[]> {
  return select<ConnectionLogRecord>(
    'SELECT * FROM connection_logs WHERE host_id = ? ORDER BY started_at DESC',
    [hostId],
  )
}

export async function searchConnectionLogs(
  query: string,
): Promise<ConnectionLogRecord[]> {
  const escapedQuery = query.replace(/[%_]/g, '\\$&')
  return select<ConnectionLogRecord>(
    'SELECT * FROM connection_logs WHERE host_name LIKE ? ESCAPE "\\" OR host_address LIKE ? ESCAPE "\\" OR username LIKE ? ESCAPE "\\" ORDER BY started_at DESC LIMIT 50',
    [`%${escapedQuery}%`, `%${escapedQuery}%`, `%${escapedQuery}%`],
  )
}

export async function toggleConnectionLogSaved(id: string): Promise<void> {
  await executeQuery(
    'UPDATE connection_logs SET is_saved = CASE WHEN is_saved = 1 THEN 0 ELSE 1 END WHERE id = ?',
    [id],
  )
}
