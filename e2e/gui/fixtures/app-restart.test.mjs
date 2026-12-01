// The restart helper, tested against processes this file starts.
//
// ## The property that matters
//
// `restartApplication` decides whether the old process is gone. A version that reported
// `restarted: true` while the old process was still alive would make every Phase E
// assertion vacuous — the "restart" would be the same process re-read, which is exactly
// the claim `rc-task04` already makes honestly and this module exists to go beyond.
//
// So the cases here drive a real child process: a `sleep`-alike that is genuinely
// stoppable, and a check that the helper's answer matches whether it is actually gone.
//
// The spawn half cannot be tested without a real Tauri binary, and is not faked: a fake
// would only prove the fake works. What is tested is the stop-and-report half, which is
// where a wrong answer is silent.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { after, describe, it } from 'node:test'

import { databaseFingerprint, normaliseWindowsPath, readHostsFromFile, restartApplication } from './app-restart.mjs'

const scratch = []
const children = []
after(() => {
  for (const child of children) {
    try {
      child.kill('SIGKILL')
    } catch {
      // Already gone.
    }
  }
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
})

/**
 * A long-lived child whose command line contains a unique marker.
 *
 * `pgrep -f` matches on the full command line, so the marker is what makes this findable
 * the same way the real binary is. The child has to be a real process: a pid the helper
 * cannot see is a pid it cannot stop, and testing with an invented number would exercise
 * nothing.
 */
function startMarkerProcess(marker) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rc-restart-'))
  scratch.push(dir)
  const script = path.join(dir, `${marker}.sh`)
  writeFileSync(script, `#!/bin/sh\nexec sleep 300\n`, { mode: 0o755 })
  const child = spawn('/bin/sh', [script, marker], { stdio: 'ignore' })
  children.push(child)
  return child
}

function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('restartApplication refuses to claim a restart it did not perform', () => {
  it('refuses when the binary path is unset', async () => {
    const result = await restartApplication({ binaryPath: '' })
    assert.equal(result.restarted, false)
    assert.match(result.reason, /GUI_E2E_BINARY is unset/)
  })

  it('refuses when the binary does not exist', async () => {
    const result = await restartApplication({ binaryPath: '/nonexistent/terminal' })
    assert.equal(result.restarted, false)
    assert.match(result.reason, /does not exist/)
  })

  it('stops a running process before it starts the replacement', async () => {
    /*
     * The stop half, against a **real executable path**: the helper finds processes with
     * `pgrep -f <binaryPath>`, so the test needs a file at that path whose command line
     * matches. A script that ends in `sleep` is that file.
     *
     * The assertion is on the kernel, not on the helper's own record: a record that says
     * "gone" about a live pid is precisely the silent failure this case exists for.
     */
    const dir = mkdtempSync(path.join(os.tmpdir(), 'rc-restart-'))
    scratch.push(dir)
    const binary = path.join(dir, 'rc-restart-victim')
    /*
     * No `exec`: `exec sleep 300` replaces the process image, so the command line the
     * victim was found by disappears and `pgrep -f` matches nothing. Measured. The real
     * binary never re-execs itself, so a child that stays put is the honest analogue —
     * and the script keeps its own name on its own command line.
     */
    writeFileSync(
      binary,
      `#!/bin/sh\ntrap 'touch ${path.join(dir, 'term-marker')}; exit 0' TERM\nsleep 300 & wait\n`,
      { mode: 0o755 },
    )

    const victim = spawn(binary, [], { stdio: 'ignore' })
    children.push(victim)
    await new Promise(resolve => setTimeout(resolve, 400))
    assert.equal(alive(victim.pid), true, 'the victim must be running before the helper runs')

    const result = await restartApplication({ binaryPath: binary, profileEnv: {}, stopOnly: true })

    assert.equal(alive(victim.pid), false, 'the original process must be gone')
    assert.equal(result.stopped.length >= 1, true, 'the helper must report what it stopped')
    assert.equal(result.allGone, true, 'every process it stopped must be reported gone')
    /*
     * ## SIGTERM first, and it has to be the step that worked
     *
     * A `SIGKILL`-only implementation also leaves the process gone, so the assertion above
     * cannot tell the two apart — measured: removing the `SIGTERM` line left this file
     * green. That matters because a Tauri app flushes its database and its recovery
     * marker on a graceful exit; killing it outright on every restart would skip the code
     * path Phase E is meant to exercise.
     *
     * The script traps `TERM` and writes a marker, so the marker's existence is proof the
     * graceful signal is what stopped it.
     */
    assert.equal(existsSync(path.join(dir, 'term-marker')), true, 'the graceful signal must be sent first')
  })
})

describe('profile database readers', () => {
  it('fingerprints an existing database and returns null for a missing one', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'rc-db-'))
    scratch.push(dir)
    const file = path.join(dir, 'terminal.db')

    assert.equal(databaseFingerprint(file), null)

    writeFileSync(file, 'not really sqlite, but the hash does not care')
    const expected = createHash('sha256')
      .update('not really sqlite, but the hash does not care')
      .digest('hex')
    assert.equal(databaseFingerprint(file), expected)
    const first = databaseFingerprint(file)
    writeFileSync(file, 'changed')
    assert.notEqual(databaseFingerprint(file), first)
  })

  it('reads hosts from a real SQLite file', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'rc-db-hosts-'))
    scratch.push(dir)
    const file = path.join(dir, 'terminal.db')
    const { DatabaseSync } = await import('node:sqlite')
    const database = new DatabaseSync(file)
    database.exec(
      'CREATE TABLE hosts (id TEXT PRIMARY KEY, name TEXT, hostname TEXT, port INTEGER)',
    )
    database
      .prepare('INSERT INTO hosts (id, name, hostname, port) VALUES (?, ?, ?, ?)')
      .run('h1', 'Probe', '127.0.0.1', 2222)
    database.close()

    assert.ok(existsSync(file))
    assert.deepEqual(await readHostsFromFile(file), [
      { id: 'h1', name: 'Probe', hostname: '127.0.0.1', port: 2222 },
    ])
  })

  it('reads the file a fresh process wrote, not a cached handle', async () => {
    /*
     * The distinction Phase E turns on: a value written after the first read must be
     * visible to a new reader. A reader that held a connection open would return the old
     * rows and make "the restore took effect" unfalsifiable.
     */
    const dir = mkdtempSync(path.join(os.tmpdir(), 'rc-db-fresh-'))
    scratch.push(dir)
    const file = path.join(dir, 'terminal.db')
    const { DatabaseSync } = await import('node:sqlite')
    const writer = new DatabaseSync(file)
    writer.exec('CREATE TABLE hosts (id TEXT PRIMARY KEY, name TEXT, hostname TEXT, port INTEGER)')
    writer.prepare('INSERT INTO hosts VALUES (?, ?, ?, ?)').run('a', 'Before', '127.0.0.1', 22)

    assert.equal((await readHostsFromFile(file))[0].name, 'Before')

    writer.prepare("UPDATE hosts SET name = 'After' WHERE id = 'a'").run()
    writer.close()

    assert.equal((await readHostsFromFile(file))[0].name, 'After')
  })
})


describe('Windows process matching', () => {
  it('finds the binary behind a path written either way', () => {
    /*
     * ## Why the comparison is normalised on both sides
     *
     * `Win32_Process.CommandLine` prints whatever the launcher wrote — backslashes, quotes,
     * any case — while the harness holds the path it was handed. A raw `includes` between
     * the two is false for the obvious case:
     *
     *   needle  `C:\Users\runner\…\terminal.exe`
     *   command `"c:/users/runner/…/terminal.exe" --flag`
     *
     * The first Windows run of `rc-task04-restore` would have found no process and reported
     * "the app is not running", which reads like a crash in the product.
     */
    assert.equal(
      normaliseWindowsPath('C:\\Users\\Runner\\App\\terminal.exe'),
      'c:/users/runner/app/terminal.exe',
    )
    assert.equal(normaliseWindowsPath('"C:\\Program Files\\T\\terminal.exe" --x').includes(
      normaliseWindowsPath('c:/program files/t/terminal.exe'),
    ), true)
  })

  it('selects only the app binary, not the WebView hosts or the shell', () => {
    /*
     * The Windows application is a process tree — the Tauri binary plus WebView2 children —
     * and `pgrep -f <binary>` matches only the top one because the children carry different
     * command lines. The Windows equivalent has to keep that property: killing a WebView2
     * host instead of the app would prove nothing about a restart.
     */
    const rows = [
      { pid: 50, ppid: 1, name: 'terminal.exe', command: '"C:\\App\\terminal.exe" --x' },
      { pid: 60, ppid: 50, name: 'msedgewebview2.exe', command: 'msedgewebview2.exe --type=renderer' },
      { pid: 70, ppid: 1, name: 'explorer.exe', command: 'explorer.exe' },
    ]
    const needle = normaliseWindowsPath('C:\\App\\terminal.exe')
    const selected = rows.filter(row => normaliseWindowsPath(row.command).includes(needle))
    assert.deepEqual(selected.map(row => row.pid), [50])
  })
})
