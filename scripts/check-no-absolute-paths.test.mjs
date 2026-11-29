// DDQ14 — the absolute-path gate has to be able to fail, and has to fail for the right
// reasons.
//
// ## What the audit found
//
// No gate scanned `dist/` or a built binary for the developer's home directory. The
// strings reach a bundle through ordinary code — a logged resolved path, an error message
// quoting a temp directory — and once shipped they disclose the account name of whoever
// built the artifact.
//
// ## Why the tests drive real files
//
// The script's whole job is walking a directory and matching bytes. A test that stubbed
// the filesystem would prove the regex and not the walk, and the walk is where the two
// measured defects lived: a gate that scanned the wrong directory (`packages/frontend/
// dist`, which vite never writes) and a gate that treated a missing directory as clean.
// Both are exercised below against real temp directories.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'

const ROOT = path.resolve(import.meta.dirname, '..')
const SCRIPT = path.join(ROOT, 'scripts/check-no-absolute-paths.mjs')

const scratch = []
after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
})

/** A throwaway dist directory containing the given files. */
function makeDist(files) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ddq14-paths-'))
  scratch.push(dir)
  mkdirSync(dir, { recursive: true })
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), content)
  }
  return dir
}

function run(args) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

describe('DDQ14 — a shipping build carries no developer home directory', () => {
  it('passes a clean bundle', () => {
    const dist = makeDist({ 'app.js': 'const greeting = "hello";' })
    const result = run(['--dist', dist])
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /1 file\(s\) clean/)
  })

  it('fails on a macOS home directory in a script', () => {
    /*
     * The name segment matters: a bare `/Users/` in a comment or a vendored regex is not
     * a leak, and failing on it would train people to ignore the gate. The pattern needs
     * a name and a trailing separator.
     */
    const dist = makeDist({ 'app.js': 'const p = "/Users/someone/secret.txt";' })
    const result = run(['--dist', dist])
    assert.equal(result.status, 1, result.stderr)
    assert.match(result.stderr, /\/Users\/someone\//)
  })

  it('fails on a Linux home directory', () => {
    const dist = makeDist({ 'chunk.js': 'console.log("/home/alice/work/app")' })
    assert.equal(run(['--dist', dist]).status, 1)
  })

  it('fails on a Windows user directory', () => {
    const dist = makeDist({ 'chunk.js': String.raw`load("C:\\Users\\bob\\app")` })
    assert.equal(run(['--dist', dist]).status, 1)
  })

  it('does not fire on the CI runner account', () => {
    /*
     * An artifact built on a runner can legitimately mention `/home/runner/` — a
     * build-time stack trace, for instance. `runner` is not a person, and failing on it
     * would make the gate red for every CI artifact.
     */
    const dist = makeDist({ 'app.js': 'at /home/runner/work/terminal/terminal/x.js' })
    const result = run(['--dist', dist])
    assert.equal(result.status, 0, result.stderr)
  })

  it('does not fire on a bare /Users/ with no account segment', () => {
    // A regex or a comment mentioning the prefix is not a leak.
    const dist = makeDist({ 'app.js': String.raw`const re = /\/Users\//;` })
    assert.equal(run(['--dist', dist]).status, 0)
  })

  it('scans a binary when one is given', () => {
    /*
     * The frontend bundle and the Rust binary are separate artifacts; a path compiled
     * into Rust (an `env!("CARGO_MANIFEST_DIR")` in a message) never reaches `dist/`.
     */
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ddq14-bin-'))
    scratch.push(dir)
    const dist = path.join(dir, 'dist')
    mkdirSync(dist, { recursive: true })
    writeFileSync(path.join(dist, 'app.js'), 'clean')
    const binary = path.join(dir, 'app.exe')
    writeFileSync(binary, '/Users/someone/target/release/terminal\0\0\0')
    const result = run(['--dist', dist, '--binary', binary])
    assert.equal(result.status, 1, result.stderr)
    assert.match(result.stderr, /app\.exe/)
  })

  it('refuses to pass when the bundle directory is missing', () => {
    /*
     * Measured: the Vault-probe gate in `ci.yml` grepped `packages/frontend/dist`, which
     * does not exist, and `grep`'s non-zero exit was read as "no match". A gate that
     * cannot find what it is supposed to scan has not cleared it, and this is the same
     * shape one level up.
     */
    const missing = path.join(os.tmpdir(), 'ddq14-does-not-exist-' + process.pid)
    const result = run(['--dist', missing])
    assert.equal(result.status, 2, 'a missing directory must be an error, not a pass')
    assert.match(result.stderr, /does not exist/)
  })
})
