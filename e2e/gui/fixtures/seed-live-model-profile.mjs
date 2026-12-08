/**
 * Seed one isolated GUI profile with a real model profile and its Vault key.
 *
 * The product never learns a test-only shortcut: the model profile is the same
 * `ai_model_profiles` row the Settings page writes, and the key lives under the
 * same `model:<id>:1:password` Vault entry the Rust transport reads. The Vault file
 * is created with the independent Node fixture implementation in
 * `scripts/verify-install/vault-crypto.mjs`, then unlocked by the spec through the
 * normal `/vaults` UI.
 *
 * The API key is read only from `TERMINAL_REAL_MODEL_KEY`; it is never returned,
 * logged or written to evidence. Missing provider variables are a NOT_RUN, not a
 * failure: ordinary GUI runs must continue without a paid endpoint.
 */
import { randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

import { createVaultFile } from '../../../scripts/verify-install/vault-crypto.mjs'
import { appConfigDir } from '../../../scripts/gui-e2e-platform.mjs'

export const LIVE_MODEL_PROFILE_ID = 'e2e-live-model'
export const LIVE_MODEL_SECRET_REF = JSON.stringify({
  kinds: ['password'],
  provider: 'vault',
  version: 1,
})

/** The Vault path the Rust product resolves through `dirs::config_dir()`. */
export function vaultPathFor(home, platform = process.platform) {
  if (platform === 'win32') {
    return path.join(home, 'AppData', 'Roaming', 'terminal', 'vault.json')
  }
  if (platform === 'darwin') {
    return path.join(
      home,
      'Library',
      'Application Support',
      'terminal',
      'vault.json',
    )
  }
  return path.join(home, '.config', 'terminal', 'vault.json')
}

function databasePath(home, configDir) {
  return path.join(configDir ?? appConfigDir(home), 'terminal.db')
}

function randomVaultPassword() {
  return randomBytes(24).toString('base64url')
}

function ensureProfileTable(database) {
  database.exec(`CREATE TABLE IF NOT EXISTS ai_model_profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    provider TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    model_id TEXT NOT NULL,
    temperature REAL,
    max_output_tokens INTEGER NOT NULL,
    timeout_ms INTEGER NOT NULL,
    streaming INTEGER NOT NULL,
    secret_ref TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`)
}

/**
 * Seed one profile.
 *
 * Returns `{ status: 'READY', profileId, vaultPassword }` or a sanitized
 * `{ status: 'NOT_RUN', reason }`. The caller passes `vaultPassword` to the spec
 * through a child-only environment variable; it is not printed.
 */
export async function seedLiveModelProfile({
  home,
  configDir,
  env = process.env,
  platform = process.platform,
  vaultPassword = null,
}) {
  const endpoint = env.TERMINAL_REAL_MODEL_ENDPOINT
  const model = env.TERMINAL_REAL_MODEL_ID
  const key = env.TERMINAL_REAL_MODEL_KEY
  const missing = [
    endpoint ? null : 'TERMINAL_REAL_MODEL_ENDPOINT',
    model ? null : 'TERMINAL_REAL_MODEL_ID',
    key ? null : 'TERMINAL_REAL_MODEL_KEY',
  ].filter(Boolean)
  if (missing.length > 0) {
    return {
      status: 'NOT_RUN',
      reason: `missing ${missing.join('/')}`,
    }
  }

  const profileId = env.GUI_E2E_LIVE_MODEL_PROFILE_ID ?? LIVE_MODEL_PROFILE_ID
  const dbPath = databasePath(home, configDir)
  mkdirSync(path.dirname(dbPath), { recursive: true })
  const { DatabaseSync } = await import('node:sqlite')
  const database = new DatabaseSync(dbPath)
  try {
    ensureProfileTable(database)
    const now = Date.now()
    database
      .prepare(
        `INSERT OR REPLACE INTO ai_model_profiles
         (id, name, provider, endpoint, model_id, temperature, max_output_tokens,
          timeout_ms, streaming, secret_ref, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        profileId,
        'E2E Live Model',
        'openai-compatible',
        endpoint,
        model,
        null,
        512,
        120_000,
        1,
        LIVE_MODEL_SECRET_REF,
        1,
        now,
        now,
      )
  } finally {
    database.close()
  }

  const password = vaultPassword ?? randomVaultPassword()
  const vaultPath = vaultPathFor(home, platform)
  mkdirSync(path.dirname(vaultPath), { recursive: true })
  createVaultFile(vaultPath, password, {
    [`model:${profileId}:1:password`]: key,
  })
  chmodSync(vaultPath, 0o600)

  return {
    status: 'READY',
    profileId,
    vaultPassword: password,
  }
}
