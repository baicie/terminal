import { expect, it, vi } from 'vitest'
import {
  initializeCoreSchema,
  parseSmokeMigrationDelay,
} from './connection-schema-core'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke }))

const ALTERS = [
  'ALTER TABLE connection_logs ADD COLUMN error_message TEXT',
  'ALTER TABLE connection_logs ADD COLUMN error_raw TEXT',
  'ALTER TABLE hosts ADD COLUMN certificate TEXT',
  'ALTER TABLE hosts ADD COLUMN jump_host_id TEXT',
  'ALTER TABLE hosts ADD COLUMN jump_host_auth_type TEXT',
  'ALTER TABLE hosts ADD COLUMN agent_forwarding INTEGER DEFAULT 0',
  "ALTER TABLE hosts ADD COLUMN shell_integration TEXT DEFAULT 'off'",
  'ALTER TABLE hosts ADD COLUMN identity_file_path TEXT',
  'ALTER TABLE hosts ADD COLUMN credential_ref TEXT',
  'ALTER TABLE ssh_keys ADD COLUMN credential_ref TEXT',
]

const HOST_COLUMNS = [
  'id',
  'name',
  'hostname',
  'port',
  'username',
  'auth_type',
  'password',
  'private_key',
  'certificate',
  'group_id',
  'is_favorite',
  'color',
  'tags',
  'port_forwards',
  'startup_command',
  'environment',
  'jump_host_id',
  'jump_host_auth_type',
  'agent_forwarding',
  'shell_integration',
  'identity_file_path',
  'credential_ref',
]
const LOG_COLUMNS = ['id', 'error_message', 'error_raw']

/** A connection whose schema is described by `tables`, i.e. by what already exists. */
function connectionWith(tables: Record<string, string[]>) {
  const select = vi.fn(async (sql: string, params: unknown[] = []) => {
    // The production code inlines the table name into pragma_table_info
    // (a bound parameter never reaches a pragma table-valued function), so the
    // mock has to read it from either the parameters or the statement.
    const inlined = /pragma_table_info\("([^"]+)"\)/.exec(sql)?.[1]
    const table = params && params.length > 0 ? String(params[0]) : (inlined ?? '')
    if (sql.includes('sqlite_master'))
      return table in tables ? [{ name: table }] : []
    if (sql.includes('pragma_table_info'))
      return (tables[table] ?? []).map(name => ({ name }))
    throw new Error(`unexpected schema query: ${sql}`)
  })
  return select
}

/** A database that is one release behind: both tables exist without the new columns. */
const legacyTables = { hosts: HOST_COLUMNS.slice(0, 12), connection_logs: ['id'] }

it('parses the test-only migration delay only in instrumented builds', () => {
  expect(parseSmokeMigrationDelay('1500', true)).toBe(1500)
  expect(parseSmokeMigrationDelay('0', true)).toBe(0)
  expect(parseSmokeMigrationDelay('-1', true)).toBe(0)
  expect(parseSmokeMigrationDelay('not-a-number', true)).toBe(0)
  expect(parseSmokeMigrationDelay('1500', false)).toBe(0)
})

it('creates and migrates the host agent forwarding setting', async () => {
  const execute = vi.fn().mockResolvedValue(undefined)

  await initializeCoreSchema({ execute })

  const statements = execute.mock.calls.map(([sql]) => String(sql))
  expect(
    statements.some(sql => sql.includes('agent_forwarding INTEGER DEFAULT 0')),
  ).toBe(true)
  expect(statements).toContain(
    'ALTER TABLE hosts ADD COLUMN agent_forwarding INTEGER DEFAULT 0',
  )
  expect(
    statements.some(sql =>
      sql.includes("shell_integration TEXT DEFAULT 'off'"),
    ),
  ).toBe(true)
  expect(statements).toContain(
    "ALTER TABLE hosts ADD COLUMN shell_integration TEXT DEFAULT 'off'",
  )
})

it('ignores the duplicate column error an existing database reports', async () => {
  const execute = vi.fn(async (sql: string) => {
    if (!sql.startsWith('ALTER TABLE')) return
    const column = sql.split(' ')[5]
    throw new Error(
      `error returned from database: duplicate column name: ${column}`,
    )
  })

  await expect(initializeCoreSchema({ execute })).resolves.toBeUndefined()

  const attempted = execute.mock.calls
    .map(([sql]) => String(sql))
    .filter(sql => sql.startsWith('ALTER TABLE'))
  expect(attempted).toEqual(ALTERS)
})

it('rethrows a migration failure that is not a duplicate column', async () => {
  const failure = new Error('disk I/O error')
  const attempted: string[] = []
  const execute = vi.fn(async (sql: string) => {
    attempted.push(sql)
    if (sql === ALTERS[0]) throw failure
  })

  await expect(initializeCoreSchema({ execute })).rejects.toBe(failure)

  // The loop stopped at the first unexpected failure: neither the remaining column
  // migrations nor the statements after them were applied to a database in an unknown
  // state.
  expect(attempted.filter(sql => sql.startsWith('ALTER TABLE'))).toEqual([
    ALTERS[0],
  ])
  expect(attempted.some(sql => sql.includes('idx_scripts_enabled'))).toBe(false)
})

it.each([
  ['a full disk', 'database or disk is full'],
  ['a locked database', 'database is locked'],
  ['a read-only database', 'attempt to write a readonly database'],
  ['a syntax error', 'near "ADD": syntax error'],
  ['a missing column', 'no such column: certificate'],
  ['an I/O failure', 'disk I/O error'],
])('does not swallow %s', async (_label, message) => {
  const execute = vi.fn(async (sql: string) => {
    if (sql.startsWith('ALTER TABLE')) throw new Error(message)
  })

  await expect(initializeCoreSchema({ execute })).rejects.toThrow(message)
})

it('snapshots the database before it runs a single schema statement', async () => {
  const order: string[] = []
  invoke.mockReset().mockImplementation(async (command: string) => {
    order.push(`invoke:${command}`)
    return {
      path: '/backups/pre-migration-1.db',
      tables: 2,
      rows: 12,
      transactionId: 'core-tx',
    }
  })
  const execute = vi.fn(async (sql: string) => {
    order.push(sql)
  })
  const info = vi.spyOn(console, 'info').mockImplementation(() => {})

  await initializeCoreSchema({ execute, select: connectionWith(legacyTables) })

  expect(invoke).toHaveBeenCalledTimes(2)
  expect(invoke).toHaveBeenNthCalledWith(
    1,
    'backup_database_before_migration',
    expect.objectContaining({ migrationId: 'core' }),
  )
  expect(invoke).toHaveBeenNthCalledWith(2, 'database_migration_completed', {
    transactionId: 'core-tx',
  })
  expect(order[0]).toBe('invoke:backup_database_before_migration')
  expect(order.at(-1)).toBe('invoke:database_migration_completed')
  expect(order.some(entry => entry.startsWith('CREATE TABLE'))).toBe(true)
  expect(info.mock.calls.join(' ')).toContain('/backups/pre-migration-1.db')
  info.mockRestore()
})

it('aborts without a single statement when the snapshot cannot be taken', async () => {
  const failure = new Error('database or disk is full')
  invoke.mockReset().mockRejectedValue(failure)
  const execute = vi.fn(async () => undefined)

  const error = await initializeCoreSchema({
    execute,
    select: connectionWith(legacyTables),
  }).catch((caught: unknown) => caught)

  expect(error).toBeInstanceOf(Error)
  expect(String((error as Error).message)).toMatch(
    /pre-migration snapshot failed, so the schema was not migrated/,
  )
  expect(String((error as Error).message)).toContain(
    'database or disk is full',
  )
  expect((error as Error).cause).toBe(failure)
  // Not one CREATE, not one ALTER: the database the snapshot failed on is untouched.
  expect(execute).not.toHaveBeenCalled()
})

it('refuses to migrate when the backend reports no snapshot path', async () => {
  invoke.mockReset().mockResolvedValue({ tables: 2, rows: 12 })
  const execute = vi.fn(async () => undefined)

  await expect(
    initializeCoreSchema({ execute, select: connectionWith(legacyTables) }),
  ).rejects.toThrow(/pre-migration snapshot failed/)
  expect(execute).not.toHaveBeenCalled()
})

it('does not snapshot a database that already has every column', async () => {
  invoke.mockReset()
  const execute = vi.fn(async () => undefined)

  await initializeCoreSchema({
    execute,
    select: connectionWith({ hosts: HOST_COLUMNS, connection_logs: LOG_COLUMNS }),
  })

  expect(invoke).not.toHaveBeenCalled()
  expect(execute).toHaveBeenCalled()
})

it('does not snapshot a database that has no tables yet', async () => {
  invoke.mockReset()
  const execute = vi.fn(async (_sql: string) => undefined)

  await initializeCoreSchema({ execute, select: connectionWith({}) })

  expect(invoke).not.toHaveBeenCalled()
  expect(
    execute.mock.calls
      .map(([sql]) => String(sql))
      .filter(sql => sql.startsWith('CREATE TABLE')),
  ).not.toHaveLength(0)
})

const PROVIDER_CORE_COLUMNS: Record<string, string[]> = {
  ai_provider_instances: [
    'id',
    'preset_id',
    'name',
    'protocol',
    'base_url',
    'auth_method',
    'credential_ref',
    'enabled',
    'allow_plaintext_loopback',
    'status',
    'status_detail',
    'last_tested_at',
    'created_at',
    'updated_at',
  ],
  ai_model_catalog: [
    'provider_instance_id',
    'model_id',
    'display_name',
    'source',
    'context_window',
    'max_output_tokens',
    'capabilities_json',
    'reasoning_efforts_json',
    'deprecated_at',
    'observed_at',
  ],
  ai_model_profiles_v2: [
    'id',
    'name',
    'provider_instance_id',
    'model_id',
    'reasoning_effort',
    'temperature',
    'max_output_tokens',
    'timeout_ms',
    'streaming',
    'enabled',
    'created_at',
    'updated_at',
  ],
}

it('creates the three Provider Core tables with the documented columns', async () => {
  const execute = vi.fn().mockResolvedValue(undefined)

  await initializeCoreSchema({ execute })

  const statements = execute.mock.calls.map(([sql]) => String(sql))
  for (const [table, columns] of Object.entries(PROVIDER_CORE_COLUMNS)) {
    const create = statements.find(sql =>
      sql.startsWith(`CREATE TABLE IF NOT EXISTS ${table} (`),
    )
    expect(create, `${table} was not created`).toBeDefined()
    for (const column of columns) {
      expect(create, `${table}.${column}`).toContain(column)
    }
  }
})

it('runs the additive Provider Core backfill after every table statement', async () => {
  const execute = vi.fn().mockResolvedValue(undefined)

  await initializeCoreSchema({ execute })

  const statements = execute.mock.calls.map(([sql]) => String(sql))
  const lastCreate = statements
    .map(sql => sql.startsWith('CREATE TABLE'))
    .lastIndexOf(true)
  const backfill = statements.filter(sql => sql.startsWith('INSERT OR IGNORE INTO ai_'))

  expect(backfill).toHaveLength(3)
  expect(statements.indexOf(backfill[0])).toBeGreaterThan(lastCreate)
  expect(backfill[0]).toContain('ai_provider_instances')
  expect(backfill[1]).toContain('ai_model_catalog')
  expect(backfill[2]).toContain('ai_model_profiles_v2')
})
