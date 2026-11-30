// `trustHostKey` — the fixture precondition every SFTP and reconnect case rests on.
//
// ## The defect this exists for
//
// `trustHostKey` skipped writing whenever the file already contained the **public
// key**:
//
//     if (existing.includes(publicKey)) return knownHosts
//
// `known_hosts` is keyed by `[host]:port`, not by key. Two rows can legitimately be
// the same daemon reached two ways — the direct port and a transparent proxy in front
// of it — and the second call then returned without writing its own line.
//
// Measured consequence: `E2E Gated` points at the proxy port, the app failed host-key
// verification, the pane never left `Idle`, and `rc-task05` recorded "the session never
// established" — which reads like a reconnect problem one level earlier than the
// ladder, and was really a one-line fixture precondition.
//
// No test covered this function, which is why the defect survived: every case that
// used it used it exactly once.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'

import { trustHostKey } from './seed-sftp-host.mjs'

const scratch = []
after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
})

/** Whether `ssh-keygen` is here at all; the fixture cannot mint keys without it. */
function keygenAvailable() {
  for (const candidate of ['ssh-keygen', '/usr/bin/ssh-keygen']) {
    try {
      execFileSync(candidate, ['-?'], { stdio: 'ignore' })
      return candidate
    } catch (error) {
      if (error?.status === 1 || error?.code === 1) return candidate
    }
  }
  return null
}

const KEYGEN = keygenAvailable()

/** A fresh throwaway HOME with a generated ed25519 host key. */
function profile() {
  const home = mkdtempSync(path.join(os.tmpdir(), 'rc-trust-host-key-'))
  scratch.push(home)
  const keyPath = path.join(home, 'host_ed25519')
  execFileSync(KEYGEN, ['-q', '-t', 'ed25519', '-N', '', '-f', keyPath], { stdio: 'ignore' })
  return { home, keyPath }
}

function knownHostsLines(home) {
  return readFileSync(path.join(home, '.ssh', 'known_hosts'), 'utf8')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
}

describe('trustHostKey writes one line per [host]:port', () => {
  it('writes the bracketed host field for a non-default port', { skip: KEYGEN === null }, async () => {
    const { home, keyPath } = profile()
    await trustHostKey({ home, hostKeyPath: keyPath, port: 2222 })
    const lines = knownHostsLines(home)
    assert.equal(lines.length, 1)
    assert.match(lines[0], /^\[127\.0\.0\.1\]:2222 ssh-ed25519 /)
  })

  it('writes a bare host for port 22', { skip: KEYGEN === null }, async () => {
    const { home, keyPath } = profile()
    await trustHostKey({ home, hostKeyPath: keyPath, port: 22 })
    assert.match(knownHostsLines(home)[0], /^127\.0\.0\.1 ssh-ed25519 /)
  })

  it('trusts a second port presenting the same key', { skip: KEYGEN === null }, async () => {
    /*
     * The measured defect, reproduced: the same daemon reached directly and through a
     * transparent proxy. The key is identical; the host field is not.
     */
    const { home, keyPath } = profile()
    await trustHostKey({ home, hostKeyPath: keyPath, port: 2201 })
    await trustHostKey({ home, hostKeyPath: keyPath, port: 2202 })

    const lines = knownHostsLines(home)
    assert.equal(lines.length, 2, `both ports must be present, got ${JSON.stringify(lines)}`)
    assert.ok(lines.some(line => line.startsWith('[127.0.0.1]:2201 ')))
    assert.ok(lines.some(line => line.startsWith('[127.0.0.1]:2202 ')))
  })

  it('is idempotent for the same port', { skip: KEYGEN === null }, async () => {
    const { home, keyPath } = profile()
    await trustHostKey({ home, hostKeyPath: keyPath, port: 2201 })
    await trustHostKey({ home, hostKeyPath: keyPath, port: 2201 })
    assert.equal(knownHostsLines(home).length, 1, 'a repeat must not append a duplicate')
  })

  it('keeps lines written by an earlier call', { skip: KEYGEN === null }, async () => {
    const { home, keyPath } = profile()
    await trustHostKey({ home, hostKeyPath: keyPath, port: 2201 })
    // An unrelated entry, as a real profile would hold.
    const file = path.join(home, '.ssh', 'known_hosts')
    writeFileSync(file, `${readFileSync(file, 'utf8')}example.com ssh-ed25519 AAAAPLACEHOLDER\n`)
    await trustHostKey({ home, hostKeyPath: keyPath, port: 2202 })

    const lines = knownHostsLines(home)
    assert.equal(lines.length, 3)
    assert.ok(lines.includes('example.com ssh-ed25519 AAAAPLACEHOLDER'))
  })
})
