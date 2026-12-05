import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { readBuildIdentity } from './upgrade-e2e.mjs'

test('reads the B binary hash from the build manifest field the builder writes', () => {
  /*
   * The regression this locks down: `readBuildIdentity` read
   * `manifest.artifacts.sha256`, a field `build-manifest.mjs` never writes. It
   * returned null on every real upgrade, and because contract reports only
   * required "a string", the evidence looked complete while binding nothing to
   * the payload executable.
   */
  const directory = mkdtempSync(path.join(os.tmpdir(), 'upgrade-build-identity-'))
  try {
    const binarySha256 = 'a'.repeat(64)
    const manifestPath = path.join(directory, 'build-manifest.json')
    writeFileSync(
      manifestPath,
      JSON.stringify({
        mode: 'smoke-evidence',
        source: {
          commit: 'b'.repeat(40),
          fingerprint: 'c'.repeat(64),
          dirty: true,
        },
        requested: {
          features: ['custom-protocol', 'smoke-probe'],
          frontendEnv: { VITE_TERMINAL_SMOKE_BUILD: '1' },
        },
        artifacts: {
          binaryPath: 'terminal',
          binarySha256: binarySha256,
          binaryBytes: 1024,
        },
      }),
    )

    const identity = readBuildIdentity(
      { 'b-build-manifest': manifestPath },
      { contractVersion: 2 },
    )
    assert.equal(identity.artifactBinarySha256, binarySha256)
    assert.equal(identity.buildMode, 'smoke-evidence')
    assert.equal(identity.sourceCommit, 'b'.repeat(40))
    assert.equal(identity.sourceFingerprint, 'c'.repeat(64))
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('a manifest without a measured binary fails the evidence binding', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'upgrade-build-identity-'))
  try {
    const manifestPath = path.join(directory, 'build-manifest.json')
    writeFileSync(
      manifestPath,
      JSON.stringify({
        mode: 'smoke-evidence',
        source: { commit: 'b'.repeat(40), fingerprint: 'c'.repeat(64) },
        artifacts: { binaryPath: 'terminal', binarySha256: null },
      }),
    )
    const identity = readBuildIdentity(
      { 'b-build-manifest': manifestPath },
      { contractVersion: 2 },
    )
    assert.equal(identity.artifactBinarySha256, null)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
