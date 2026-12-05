// L1 — connection history must page by the exact `(started_at, id)` key.
//
// The SQLite database is real (`node:sqlite`) and the schema comes from the
// product's own initializer, not a hand-copied table. The only stand-in is the
// Tauri plugin connection: it forwards `select`/`executeQuery` to this database,
// so the query under test -- including its tie-breaker and cursor comparison --
// is the one that ships.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { initializeCoreSchema } from './connection-schema-core'
import type { ConnectionLogRecord } from './types'

interface TestConnection {
  execute: (sql: string, params?: unknown[]) => Promise<unknown>
  select: (sql: string, params?: unknown[]) => Promise<unknown[]>
}

const holder = vi.hoisted(() => ({
  database: null as TestConnection | null,
}))

vi.mock('./connection', () => ({
  executeQuery: (sql: string, params: unknown[] = []) =>
    holder.database!.execute(sql, params),
  select: (sql: string, params: unknown[] = []) =>
    holder.database!.select(sql, params),
  selectStrict: (sql: string, params: unknown[] = []) =>
    holder.database!.select(sql, params),
}))

import {
  clearConnectionLogs,
  getConnectionLogs,
  getConnectionLogsPage,
} from './connection-logs'

const TOTAL = 251
const PAGE_SIZE = 100

let db: DatabaseSync
let connection: TestConnection
let openDatabases: DatabaseSync[] = []

function bind(params: unknown[]): never[] {
  return params as never[]
}

function makeConnection(database: DatabaseSync): TestConnection {
  return {
    async execute(sql, params = []) {
      database.prepare(sql).run(...bind(params))
    },
    async select(sql, params = []) {
      return database
        .prepare(sql)
        .all(...bind(params))
        .map(row => ({ ...(row as Record<string, unknown>) }))
    },
  }
}

function insertLog(
  index: number,
  overrides: Partial<ConnectionLogRecord> = {},
): ConnectionLogRecord {
  const record: ConnectionLogRecord = {
    id: `log-${String(index).padStart(4, '0')}`,
    host_id: index % 3 === 0 ? null : `host-${index % 5}`,
    host_name: index % 7 === 0 ? '' : `host ${index}`,
    host_address: `10.1.0.${index % 255}`,
    username: 'tester',
    connection_type: 'ssh',
    // Three records share each timestamp, so every 100-row page boundary falls
    // inside a tie. A timestamp-only cursor cannot pass this fixture.
    started_at: 1_700_000_000_000 + Math.floor(index / 3),
    ended_at: 1_700_000_001_000 + Math.floor(index / 3),
    duration_seconds: 1,
    is_saved: index % 7 === 0 ? 1 : 0,
    notes: null,
    error_message: index % 11 === 0 ? 'authentication failed' : null,
    error_raw: null,
    ...overrides,
  }

  db.prepare(
    `INSERT INTO connection_logs
      (id, host_id, host_name, host_address, username, connection_type,
       started_at, ended_at, duration_seconds, is_saved, notes,
       error_message, error_raw)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    record.id,
    record.host_id,
    record.host_name,
    record.host_address,
    record.username,
    record.connection_type,
    record.started_at,
    record.ended_at,
    record.duration_seconds,
    record.is_saved,
    record.notes,
    record.error_message ?? null,
    record.error_raw ?? null,
  )
  return record
}

function expectedOrder(rows: ConnectionLogRecord[]): ConnectionLogRecord[] {
  return [...rows].sort(
    (left, right) =>
      right.started_at - left.started_at ||
      (left.id < right.id ? 1 : left.id > right.id ? -1 : 0),
  )
}

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  openDatabases.push(db)
  connection = makeConnection(db)
  holder.database = connection
  await initializeCoreSchema(connection)
  for (let index = 0; index < 5; index++) {
    db.prepare(
      'INSERT INTO hosts (id, name, hostname, username) VALUES (?, ?, ?, ?)',
    ).run(`host-${index}`, `host ${index}`, '127.0.0.1', 'tester')
  }
})

afterEach(() => {
  holder.database = null
  for (const open of openDatabases) {
    try {
      open.close()
    } catch {
      // already closed by the test
    }
  }
  openDatabases = []
  vi.clearAllMocks()
})

describe('L1 — connection history keyset pagination', () => {
  it('reads 251 rows in three pages without omissions or duplicates', async () => {
    const rows = Array.from({ length: TOTAL }, (_, index) => insertLog(index))
    const expected = expectedOrder(rows)

    const first = await getConnectionLogsPage({ limit: PAGE_SIZE })
    expect(first.items).toHaveLength(PAGE_SIZE)
    expect(first.nextCursor).toEqual({
      startedAt: expected[PAGE_SIZE - 1].started_at,
      id: expected[PAGE_SIZE - 1].id,
    })
    // The boundary tie is what makes the second half of the key meaningful.
    expect(expected[PAGE_SIZE - 1].started_at).toBeCloseTo(
      expected[PAGE_SIZE].started_at,
    )

    const second = await getConnectionLogsPage({
      limit: PAGE_SIZE,
      cursor: first.nextCursor,
    })
    expect(second.items).toHaveLength(PAGE_SIZE)

    const third = await getConnectionLogsPage({
      limit: PAGE_SIZE,
      cursor: second.nextCursor,
    })
    expect(third.items).toHaveLength(TOTAL - PAGE_SIZE * 2)
    expect(third.nextCursor).toBeNull()

    const ids = [...first.items, ...second.items, ...third.items].map(
      row => row.id,
    )
    expect(ids).toEqual(expected.map(row => row.id))
    expect(new Set(ids).size).toBe(TOTAL)
  })

  it('continues correctly when the cursor row was deleted between pages', async () => {
    const rows = Array.from({ length: TOTAL }, (_, index) => insertLog(index))
    const expected = expectedOrder(rows)
    const first = await getConnectionLogsPage({ limit: PAGE_SIZE })
    const cursorRow = first.items.at(-1)!

    db.prepare('DELETE FROM connection_logs WHERE id = ?').run(cursorRow.id)

    const second = await getConnectionLogsPage({
      limit: PAGE_SIZE,
      cursor: first.nextCursor,
    })
    expect(second.items[0]?.id).toBe(expected[PAGE_SIZE].id)
    expect(second.items.some(row => row.id === cursorRow.id)).toBe(false)
  })

  it('keeps saved rows when clearing history', async () => {
    const rows = Array.from({ length: TOTAL }, (_, index) => insertLog(index))
    const saved = rows.filter(row => row.is_saved === 1).map(row => row.id)

    await clearConnectionLogs()

    const remaining = await getConnectionLogs(500)
    expect(remaining.map(row => row.id).sort()).toEqual([...saved].sort())
    const page = await getConnectionLogsPage({ limit: PAGE_SIZE })
    expect(page.nextCursor).toBeNull()
    expect(page.items.map(row => row.id).sort()).toEqual([...saved].sort())
  })

  it('returns only the explicit projection even when a new column is added', async () => {
    const sentinel = 'DO-NOT-EXPOSE'
    db.exec('ALTER TABLE connection_logs ADD COLUMN internal_secret TEXT')
    db.prepare(
      `INSERT INTO connection_logs
        (id, host_id, host_name, host_address, connection_type, started_at,
         internal_secret)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run('secret-row', null, 'secret host', '127.0.0.1', 'ssh', 1, sentinel)

    const page = await getConnectionLogsPage()
    expect(page.items).toHaveLength(1)
    expect(Object.keys(page.items[0])).not.toContain('internal_secret')
    expect(JSON.stringify(page.items)).not.toContain(sentinel)
  })
})
