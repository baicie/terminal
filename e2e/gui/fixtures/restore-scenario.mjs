/**
 * The data a two-stage restore scenario puts around the product's own backup/restore.
 *
 * The product path being measured is the backup and the restore. The rows that prove a
 * restore replaced the whole profile — a snippet, reconnect settings, a host that must
 * disappear — are written through SQLite so the case does not spend its budget driving
 * three unrelated editors. Stage B reads the same rows back and, for the user-visible
 * facts, checks the GUI.
 */
import { DatabaseSync } from 'node:sqlite'

export const RESTORE_SNIPPET_ID = 'restore-scenario-snippet'
export const RESTORE_SNIPPET_NAME = 'Restore Scenario Snippet'
export const RESTORE_EPHEMERAL_HOST_ID = 'restore-ephemeral-host'
export const RESTORE_EPHEMERAL_HOST_NAME = 'Restore Ephemeral Host'
export const RESTORE_RECONNECT_BASE_MS = 7_000
export const RESTORE_RECONNECT_ATTEMPTS = 7

function open(databaseFile) {
  const database = new DatabaseSync(databaseFile)
  database.exec('PRAGMA busy_timeout = 30000')
  return database
}

/** Seed the rows that must survive in the backup. */
export function seedRestoreScenarioData(databaseFile) {
  const database = open(databaseFile)
  try {
    database
      .prepare(
        'INSERT OR REPLACE INTO snippets (id, name, description, script, package_id, tags, variables) ' +
          'VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        RESTORE_SNIPPET_ID,
        RESTORE_SNIPPET_NAME,
        'restored with the profile',
        'echo restore-scenario',
        null,
        null,
        null,
      )
    const settingsRow = database
      .prepare("SELECT value FROM settings WHERE key = 'app_settings'")
      .get()
    let settings = {}
    if (settingsRow?.value) {
      try {
        settings = JSON.parse(String(settingsRow.value))
      } catch {
        settings = {}
      }
    }
    settings.reconnectBaseDelayMs = RESTORE_RECONNECT_BASE_MS
    settings.reconnectMaxAttempts = RESTORE_RECONNECT_ATTEMPTS
    database
      .prepare(
        "INSERT OR REPLACE INTO settings (key, value) VALUES ('app_settings', ?)",
      )
      .run(JSON.stringify(settings))
  } finally {
    database.close()
  }
}

/**
 * Mutate everything the backup holds, after the backup exists.
 *
 * All of these must be undone by the restore: the host row deleted, the snippet deleted,
 * the reconnect settings changed, and a host created after the backup removed.
 */
export function mutateRestoreScenarioData(
  databaseFile,
  { backupHostId, deleteHostIds = [] },
) {
  const database = open(databaseFile)
  try {
    database.exec('BEGIN IMMEDIATE')
    for (const hostId of new Set([backupHostId, ...deleteHostIds])) {
      database.prepare('DELETE FROM hosts WHERE id = ?').run(hostId)
    }
    database
      .prepare('DELETE FROM snippets WHERE id = ?')
      .run(RESTORE_SNIPPET_ID)
    const settingsRow = database
      .prepare("SELECT value FROM settings WHERE key = 'app_settings'")
      .get()
    let settings = {}
    if (settingsRow?.value) {
      try {
        settings = JSON.parse(String(settingsRow.value))
      } catch {
        settings = {}
      }
    }
    settings.reconnectBaseDelayMs = 250
    settings.reconnectMaxAttempts = 2
    database
      .prepare(
        "INSERT OR REPLACE INTO settings (key, value) VALUES ('app_settings', ?)",
      )
      .run(JSON.stringify(settings))
    const now = Date.now()
    database
      .prepare(
        'INSERT OR REPLACE INTO hosts ' +
          '(id, name, hostname, port, username, auth_type, is_favorite, created_at, updated_at) ' +
          "VALUES (?, ?, '127.0.0.1', 1, 'ephemeral', 'password', 0, ?, ?)",
      )
      .run(RESTORE_EPHEMERAL_HOST_ID, RESTORE_EPHEMERAL_HOST_NAME, now, now)
    database.exec('COMMIT')
  } catch (error) {
    try {
      database.exec('ROLLBACK')
    } catch {
      // The transaction may not have started.
    }
    throw error
  } finally {
    database.close()
  }
}

/** Read the three restored facts from the file, for comparison with the GUI. */
export function readRestoreScenarioData(databaseFile) {
  const database = open(databaseFile)
  try {
    const hosts = database
      .prepare(
        'SELECT id, name, hostname, port, username, auth_type, ' +
          '(private_key IS NOT NULL AND length(private_key) > 0) AS private_key_present ' +
          'FROM hosts ORDER BY id',
      )
      .all()
      .map(row => ({ ...row }))
    const snippets = database
      .prepare('SELECT id, name, script FROM snippets ORDER BY id')
      .all()
      .map(row => ({ ...row }))
    const settingsRow = database
      .prepare("SELECT value FROM settings WHERE key = 'app_settings'")
      .get()
    let settings = null
    try {
      settings = settingsRow?.value
        ? JSON.parse(String(settingsRow.value))
        : null
    } catch {
      settings = null
    }
    return {
      hosts,
      snippets,
      settings: {
        reconnectBaseDelayMs: settings?.reconnectBaseDelayMs ?? null,
        reconnectMaxAttempts: settings?.reconnectMaxAttempts ?? null,
      },
    }
  } finally {
    database.close()
  }
}
