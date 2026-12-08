import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  LIVE_MODEL_SECRET_REF,
  seedLiveModelProfile,
  vaultPathFor,
} from './seed-live-model-profile.mjs'
import { verifyVaultFile } from '../../../scripts/verify-install/vault-crypto.mjs'

function scratch() {
  return mkdtempSync(path.join(os.tmpdir(), 'terminal-live-model-seed-'))
}

test('missing provider variables are NOT_RUN and write nothing', async () => {
  const home = scratch()
  try {
    const result = await seedLiveModelProfile({
      home,
      configDir: path.join(home, 'config'),
      env: {},
    })
    assert.equal(result.status, 'NOT_RUN')
    assert.match(result.reason, /TERMINAL_REAL_MODEL_KEY/)
    assert.throws(() => readFileSync(path.join(home, 'config', 'terminal.db')))
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('a ready profile writes the product row and a decryptable Vault entry', async () => {
  const home = scratch()
  try {
    const configDir = path.join(home, 'config')
    const vaultPassword = ['test-only', 'vault', 'password'].join('-')
    const key = ['sk', 'test-only', 'not-a-real-key'].join('-')
    const result = await seedLiveModelProfile({
      home,
      configDir,
      env: {
        TERMINAL_REAL_MODEL_ENDPOINT: 'https://example.invalid/v1',
        TERMINAL_REAL_MODEL_ID: 'test-model',
        TERMINAL_REAL_MODEL_KEY: key,
      },
      vaultPassword,
    })
    assert.equal(result.status, 'READY')
    assert.equal(result.profileId, 'e2e-live-model')
    assert.equal(result.vaultPassword, vaultPassword)

    const { DatabaseSync } = await import('node:sqlite')
    const database = new DatabaseSync(path.join(configDir, 'terminal.db'))
    try {
      const row = database
        .prepare(
          'SELECT id, model_id, secret_ref, enabled FROM ai_model_profiles WHERE id = ?',
        )
        .get(result.profileId)
      assert.equal(row.model_id, 'test-model')
      assert.equal(row.secret_ref, LIVE_MODEL_SECRET_REF)
      assert.equal(row.enabled, 1)
    } finally {
      database.close()
    }

    const verified = verifyVaultFile(vaultPathFor(home), vaultPassword, {
      'model:e2e-live-model:1:password': key,
    })
    assert.equal(verified.verified, true)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
