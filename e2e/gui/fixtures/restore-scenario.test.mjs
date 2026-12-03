import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, describe, it } from 'node:test'

import {
  mutateRestoreScenarioData,
  readRestoreScenarioData,
  RESTORE_EPHEMERAL_HOST_ID,
  RESTORE_RECONNECT_ATTEMPTS,
  RESTORE_RECONNECT_BASE_MS,
  RESTORE_SNIPPET_ID,
  seedRestoreScenarioData,
} from './restore-scenario.mjs'

const directory = mkdtempSync(path.join(os.tmpdir(), 'restore-scenario-'))
const databaseFile = path.join(directory, 'terminal.db')
const database = new DatabaseSync(databaseFile)
database.exec(`
  CREATE TABLE hosts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, hostname TEXT NOT NULL,
    port INTEGER, username TEXT NOT NULL, auth_type TEXT,
    private_key TEXT, is_favorite INTEGER DEFAULT 0,
    created_at INTEGER, updated_at INTEGER
  );
  CREATE TABLE snippets (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, script TEXT NOT NULL,
    package_id TEXT, tags TEXT, variables TEXT
  );
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
`)
database
  .prepare(
    'INSERT INTO hosts (id, name, hostname, port, username, auth_type, private_key) ' +
      "VALUES ('e2e-sftp-host', 'Fixture', '127.0.0.1', 2222, 'runner', 'key', 'private')",
  )
  .run()
database.close()

after(() => {
  rmSync(directory, { recursive: true, force: true })
})

describe('restore scenario data', () => {
  it('seeds, mutates and reads the three restored facts', () => {
    seedRestoreScenarioData(databaseFile)
    const seeded = readRestoreScenarioData(databaseFile)
    assert.ok(
      seeded.snippets.some(snippet => snippet.id === RESTORE_SNIPPET_ID),
    )
    assert.deepEqual(seeded.settings, {
      reconnectBaseDelayMs: RESTORE_RECONNECT_BASE_MS,
      reconnectMaxAttempts: RESTORE_RECONNECT_ATTEMPTS,
    })

    mutateRestoreScenarioData(databaseFile, {
      backupHostId: 'e2e-sftp-host',
      deleteHostIds: ['probe-host'],
    })
    let mutated = readRestoreScenarioData(databaseFile)
    assert.ok(!mutated.hosts.some(host => host.id === 'e2e-sftp-host'))
    assert.ok(mutated.hosts.some(host => host.id === RESTORE_EPHEMERAL_HOST_ID))
    assert.ok(
      !mutated.snippets.some(snippet => snippet.id === RESTORE_SNIPPET_ID),
    )
    assert.deepEqual(mutated.settings, {
      reconnectBaseDelayMs: 250,
      reconnectMaxAttempts: 2,
    })

    seedRestoreScenarioData(databaseFile)
    mutated = readRestoreScenarioData(databaseFile)
    assert.ok(
      mutated.snippets.some(snippet => snippet.id === RESTORE_SNIPPET_ID),
    )
    assert.deepEqual(mutated.settings, {
      reconnectBaseDelayMs: RESTORE_RECONNECT_BASE_MS,
      reconnectMaxAttempts: RESTORE_RECONNECT_ATTEMPTS,
    })
  })
})
