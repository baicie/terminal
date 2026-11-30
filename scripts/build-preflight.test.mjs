// RC TASK 02.4 — a preflight that cannot fail is not a preflight.
//
// ## What these cases are for
//
// Run 46248678987 burned an hour across three platforms waiting for a timeout that a
// five-second read of the artifact would have predicted. The value of a preflight is
// entirely in what it refuses, so every case here is a **refusal**: no binary, a binary with
// the smoke frontend and no smoke commands, a missing dist, a binary that never embedded its
// frontend, and a profile that resolves outside the throwaway root.
//
// The one positive case exists to show the others are not refusing everything.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'

import { preflightArtifact, preflightProfile } from './build-preflight.mjs'

const scratch = []
after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
})

/**
 * A fake artifact.
 *
 * `chunks` controls whether the binary carries embedded frontend chunk names — the property
 * that distinguishes a `tauri build` binary from a bare `cargo build --release`, which has a
 * `dist` on disk and never runs it.
 */
function artifact({ commands = [], chunks = false, dist = true } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rc-task02-preflight-'))
  scratch.push(dir)
  const distDirectory = path.join(dir, 'dist')
  if (dist) {
    mkdirSync(distDirectory, { recursive: true })
    writeFileSync(path.join(distDirectory, 'index.html'), '<html></html>')
  }
  const binaryFile = path.join(dir, 'terminal')
  const chunkNames = chunks ? ' index.Aa1.js terminal.Bb2.js ' : ' '
  writeFileSync(binaryFile, `\0\0${chunkNames}${commands.join('')}\0\0`)
  return { distDirectory, binaryFile }
}

describe('RC TASK 02.4 — the preflight refuses what the outage looked like', () => {
  it('passes a complete smoke artifact', () => {
    const { distDirectory, binaryFile } = artifact({
      commands: ['terminal_smoke_config'],
      chunks: true,
    })
    const result = preflightArtifact({ binaryFile, distDirectory, expect: 'smoke-evidence' })
    assert.equal(result.ok, true, result.reason ?? '')
    assert.equal(result.checks.length, 4)
  })

  it('refuses a binary that does not exist, naming the path', () => {
    const { distDirectory } = artifact()
    const result = preflightArtifact({
      binaryFile: path.join(distDirectory, 'absent'),
      distDirectory,
      expect: 'smoke-evidence',
    })
    assert.equal(result.ok, false)
    assert.match(result.reason, /does not exist/)
  })

  it('refuses the exact artifact run 46248678987 shipped', () => {
    /*
     * The measured shape: a smoke frontend (so `VITE_TERMINAL_SMOKE_BUILD=1` was set), an
     * embedded dist (so `tauri build` ran), and no smoke Rust commands (so `--features
     * smoke-probe` was not passed). The preflight must stop here.
     */
    const { distDirectory, binaryFile } = artifact({ commands: [], chunks: true })
    const result = preflightArtifact({ binaryFile, distDirectory, expect: 'smoke-evidence' })
    assert.equal(result.ok, false)
    assert.match(result.reason, /smoke probe commands registered/)
    assert.match(result.reason, /main\.tsx evaluated/)
  })

  it('refuses a binary built without its frontend', () => {
    /*
     * The other artefact that looks complete: `cargo build --release` without
     * `custom-protocol` leaves a `dist` on disk and compiles none of it into the binary, so
     * the app starts and renders nothing. Same symptom as a missing probe, different cause.
     */
    const { distDirectory, binaryFile } = artifact({
      commands: ['terminal_smoke_config'],
      chunks: false,
    })
    const result = preflightArtifact({ binaryFile, distDirectory, expect: 'smoke-evidence' })
    assert.equal(result.ok, false)
    assert.match(result.reason, /never runs|custom-protocol/)
  })

  it('refuses when the frontend was never built', () => {
    const { distDirectory, binaryFile } = artifact({
      commands: ['terminal_smoke_config'],
      chunks: true,
      dist: false,
    })
    const result = preflightArtifact({ binaryFile, distDirectory, expect: 'smoke-evidence' })
    assert.equal(result.ok, false)
    assert.match(result.reason, /frontend is embedded/)
  })

  it('refuses a production artifact that carries the probe, and the reverse', () => {
    const withProbe = artifact({ commands: ['terminal_smoke_config'], chunks: true })
    assert.equal(
      preflightArtifact({ ...withProbe, expect: 'production' }).ok,
      false,
      'a production artifact with a test surface must be refused',
    )

    const clean = artifact({ commands: [], chunks: true })
    assert.equal(
      preflightArtifact({ ...clean, expect: 'production' }).ok,
      true,
      'a clean production artifact must pass',
    )
  })
})

describe('RC TASK 02.4 — the profile must resolve inside the throwaway root', () => {
  it('accepts a config directory under the home', () => {
    const home = mkdtempSync(path.join(os.tmpdir(), 'rc-profile-'))
    scratch.push(home)
    const result = preflightProfile({
      configDir: 'Library/Application Support/com.baicie.termius',
      home,
    })
    assert.equal(result.ok, true, result.reason ?? '')
  })

  it('refuses an absolute config directory outside the home', () => {
    /*
     * What happens when the harness forwards an absolute path: the app writes into a real
     * profile while the run believes it is isolated. `check-gui-e2e-profile-isolation.mjs`
     * proves this on a running process; this refuses it before start.
     */
    const result = preflightProfile({
      configDir: '/Users/someone/Library/Application Support/com.baicie.termius',
      home: '/tmp/throwaway-profile',
    })
    assert.equal(result.ok, false)
    assert.match(result.reason, /inside the throwaway profile/)
  })

  it('refuses when either variable is unset', () => {
    assert.equal(preflightProfile({ configDir: '', home: '/tmp/x' }).ok, false)
    assert.equal(preflightProfile({ configDir: 'x', home: '' }).ok, false)
  })

  it('refuses a symlink inside the profile that points outside it', () => {
    /*
     * The case a prefix test cannot see. `home/Library` is a symlink to a directory
     * outside the profile; the string `home/Library/...` starts with `home`, so the
     * first layer passes and the app writes into a real profile while the run believes
     * it is isolated.
     */
    const home = mkdtempSync(path.join(os.tmpdir(), 'rc-profile-link-'))
    scratch.push(home)
    const outside = mkdtempSync(path.join(os.tmpdir(), 'rc-profile-outside-'))
    scratch.push(outside)
    symlinkSync(outside, path.join(home, 'Library'))

    const result = preflightProfile({
      configDir: 'Library/Application Support/com.baicie.termius',
      home,
    })
    assert.equal(result.ok, false)
    assert.match(result.reason, /symlink escapes|outside/)
  })

  it('accepts a config directory the app has not created yet', () => {
    // The common shape: the profile root exists, the app config directory does not. A
    // missing component is not a symlink, so this must pass rather than fail closed on
    // "does not exist".
    const home = mkdtempSync(path.join(os.tmpdir(), 'rc-profile-fresh-'))
    scratch.push(home)
    const result = preflightProfile({ configDir: 'Library/Application Support/x', home })
    assert.equal(result.ok, true, result.reason ?? '')
  })

  it('refuses when the profile root itself does not exist', () => {
    const result = preflightProfile({
      configDir: 'Library/x',
      home: '/nonexistent/rc-profile-root',
    })
    assert.equal(result.ok, false)
    assert.match(result.reason, /does not exist/)
  })
})
