import { describe, expect, it } from 'vitest'
import type { ConnectionLogRecord } from '@/service/database/types'
import type { TransferRecord } from '@/store/transfer-queue'
import {
  connectionLogToEntry,
  logEntryKey,
  mergeLogEntries,
  type LogEntry,
} from './log-entry'
import { transferRecordToLogEntry } from './transfer-log-source'

function transfer(
  overrides: Partial<TransferRecord> & Pick<TransferRecord, 'id'>,
): TransferRecord {
  return {
    kind: 'upload',
    name: 'config.json',
    localPath: '/tmp/config.json',
    remotePath: '/srv/config.json',
    sessionId: 'session-a',
    status: 'running',
    bytesDone: 0,
    bytesTotal: 100,
    speed: 0,
    startedAt: 100,
    ...overrides,
  }
}

function entry(
  source: LogEntry['source'],
  id: string,
  observedAt: number | null,
): LogEntry {
  return {
    source,
    id,
    observedAt,
    hostId: null,
    sessionId: null,
    level: 'info',
    summary: `${source}-${id}`,
  }
}

describe('L2 — transfer log source', () => {
  it('keeps two same-name transfers from different hosts separate', () => {
    const first = transferRecordToLogEntry(
      transfer({ id: 'a-1', sessionId: 'session-a' }),
    )
    const second = transferRecordToLogEntry(
      transfer({ id: 'b-1', sessionId: 'session-b' }),
    )

    expect(first.summary).toContain('config.json')
    expect(second.summary).toContain('config.json')
    expect(logEntryKey(first)).not.toBe(logEntryKey(second))
    expect(first.sessionId).toBe('session-a')
    expect(second.sessionId).toBe('session-b')
  })

  it('keeps a failed attempt when a retry starts as a new attempt', () => {
    const failed = transferRecordToLogEntry(
      transfer({ id: 'attempt-1', status: 'error', message: 'timed out' }),
    )
    const retry = transferRecordToLogEntry(
      transfer({ id: 'attempt-2', status: 'running', bytesDone: 40 }),
    )
    const entries = mergeLogEntries([[failed], [retry]])

    expect(entries).toHaveLength(2)
    expect(entries.some(item => item.id === 'attempt-1')).toBe(true)
    expect(entries.find(item => item.id === 'attempt-1')?.summary).toContain(
      'failed',
    )
    expect(entries.find(item => item.id === 'attempt-2')?.summary).toContain(
      'running',
    )
  })

  it('updates the same row on progress and only says completed on done', () => {
    const running = transferRecordToLogEntry(
      transfer({ id: 't-1', status: 'running', bytesDone: 25 }),
    )
    const progressed = transferRecordToLogEntry(
      transfer({ id: 't-1', status: 'running', bytesDone: 75 }),
    )
    const done = transferRecordToLogEntry(
      transfer({ id: 't-1', status: 'done', bytesDone: 100 }),
    )

    expect(logEntryKey(running)).toBe(logEntryKey(progressed))
    expect(running.summary).toContain('25/100 bytes')
    expect(progressed.summary).toContain('75/100 bytes')
    expect(running.summary).not.toContain('completed')
    expect(done.summary).toContain('completed')
    expect(done.level).toBe('info')
  })

  it('marks error and cancellation levels without inventing success', () => {
    expect(
      transferRecordToLogEntry(transfer({ id: 'e', status: 'error' })).level,
    ).toBe('error')
    expect(
      transferRecordToLogEntry(transfer({ id: 'c', status: 'cancelled' }))
        .level,
    ).toBe('warn')
    expect(
      transferRecordToLogEntry(transfer({ id: 'q', status: 'queued' })).level,
    ).toBe('info')
  })
})

describe('L2 — merged log order', () => {
  it('orders reverse-chronologically with unknown times last and stable ties', () => {
    const merged = mergeLogEntries([
      [entry('connection', 'c-1', 100)],
      [entry('transfer', 't-1', 300), entry('transfer', 't-2', 200)],
      [entry('app', 'a-1', null), entry('app', 'a-2', 300)],
    ])

    expect(merged.map(item => logEntryKey(item))).toEqual([
      'app:a-2',
      'transfer:t-1',
      'transfer:t-2',
      'connection:c-1',
      'app:a-1',
    ])
  })

  it('deduplicates an updated entry by (source, id)', () => {
    const before = entry('transfer', 'same', 100)
    const after = { ...before, summary: 'updated' }
    const merged = mergeLogEntries([[before], [after]])

    expect(merged).toHaveLength(1)
    expect(merged[0].summary).toBe('updated')
  })

  it('maps unknown connection host and error state without guessing a time', () => {
    const log: ConnectionLogRecord = {
      id: 'connection-1',
      host_id: null,
      host_name: '',
      host_address: '',
      username: null,
      connection_type: 'ssh',
      started_at: Number.NaN,
      ended_at: null,
      duration_seconds: null,
      is_saved: 0,
      notes: null,
      error_message: 'authentication failed',
      error_raw: null,
    }
    const mapped = connectionLogToEntry(log)

    expect(mapped.summary).toContain('Unknown host')
    expect(mapped.summary).toContain('failed')
    expect(mapped.level).toBe('error')
    expect(mapped.observedAt).toBeNull()
  })
})
