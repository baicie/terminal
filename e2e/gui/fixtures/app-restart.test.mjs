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
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { after, describe, it } from 'node:test'

import { STARTUP_LOG_MARKER, databaseFingerprint, normaliseWindowsPath, readHostsFromFile, restartApplication, waitForRestoredHost } from './app-restart.mjs'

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
    /*
     * ## Wait until the trap is installed, not just until `pgrep` can see the script
     *
     * ## The race this replaces
     *
     * The original `setTimeout(400)` was doing two jobs without saying so: giving the kernel
     * time to publish a matching command line, **and** giving `/bin/sh` time to install the
     * `trap` handler. Replacing it with a poll on `pgrep` fixed only the first — and made
     * the second worse, because the poll returns as soon as the script appears, which is
     * before the trap exists. Measured: `victim.signalCode` was `SIGTERM`, the helper
     * reported the pid gone, and no marker was ever written.
     *
     * A signal delivered before `trap` runs terminates the shell by default, so the marker
     * is the honest signal that the handler was ready. The script writes a readiness file
     * as its first statement, and the wait is on that file — the same kind of evidence as
     * the marker itself, rather than a sleep that guesses.
     */
    const readyFile = path.join(dir, 'ready')
    writeFileSync(
      binary,
      /* The readiness file first, then the trap: a signal before this point is not a test
       * of graceful shutdown, it is a test of default disposition. */
      `#!/bin/sh\ntouch ${readyFile}\ntrap 'touch ${path.join(dir, 'term-marker')}; exit 0' TERM\nwhile :; do sleep 1; done\n`,
      { mode: 0o755 },
    )

    const victim = spawn(binary, [], { stdio: 'ignore' })
    children.push(victim)
    /*
     * ## Wait on the two facts the helper depends on, not on a clock
     *
     * The original `setTimeout(400)` was doing two jobs without saying so: giving the
     * kernel time to publish a command line that `pgrep -f` matches, and giving `/bin/sh`
     * time to install its `trap` handler.
     *
     * Replacing it with a `pgrep` poll fixed only the first, and made the second worse:
     * the poll returns the moment the script appears, which is *before* the trap exists. A
     * signal delivered then terminates the shell by default, so `signalCode` read
     * `SIGTERM`, the helper reported the pid gone, and no marker was ever written —
     * measured, and it is why this file started failing intermittently.
     *
     * The script therefore touches a readiness file as its first statement, and the wait is
     * on that file *and* on `pgrep` agreeing. Both are observations of the thing being
     * tested rather than a sleep that guesses how long the machine needs.
     */
    const visibleDeadline = Date.now() + 10_000
    let visible = false
    let lastPollError = null
    while (Date.now() < visibleDeadline) {
      if (!existsSync(readyFile)) {
        // The trap is not installed yet; a signal now would kill the shell outright.
        await new Promise(resolve => setTimeout(resolve, 50))
        continue
      }
      try {
        visible = execFileSync('pgrep', ['-f', binary], { encoding: 'utf8' })
          .split('\n')
          .map(line => Number.parseInt(line.trim(), 10))
          .includes(victim.pid)
      } catch (error) {
        /*
         * `pgrep` exits 1 when nothing matches, which is a real "not yet". Anything else —
         * a missing binary, a permission error, an undefined import — is a defect in this
         * test, and the first version swallowed it into `visible = false` and reported it
         * as "pgrep could not see the process". Recorded so the next reader does not have
         * to rediscover that.
         */
        if (error?.status !== 1) lastPollError = error
        visible = false
      }
      if (visible) break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.equal(
      visible,
      true,
      'pgrep must be able to see the victim before the helper runs' +
        (lastPollError ? ` (the poll itself failed: ${lastPollError.message})` : ''),
    )
    assert.equal(alive(victim.pid), true, 'the victim must be running before the helper runs')

    const result = await restartApplication({ binaryPath: binary, profileEnv: {}, stopOnly: true })
    if (process.env.DEBUG_RESTART) {
      const { readdirSync } = await import('node:fs')
      console.log('DEBUG dir:', dir, 'files:', readdirSync(dir))
      console.log('DEBUG result:', JSON.stringify(result))
      console.log('DEBUG victim:', victim.pid, victim.exitCode, victim.signalCode)
    }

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
    /*
     * ## The marker is written asynchronously, so the check has to wait for it
     *
     * `/bin/sh` runs a `trap` only after the command it is currently waiting on returns —
     * the shell does not interrupt `wait` to run the handler. The helper returns as soon as
     * the process is gone, which is **before** the script has finished writing.
     *
     * Measured: `victim.signalCode` was `SIGTERM` and the helper reported the pid gone,
     * while the marker file did not exist yet. A direct reproduction with a one-second
     * pause between the signal and the check did find it — which is what identified this as
     * a wait, not as a wrong signal.
     */
    const markerDeadline = Date.now() + 5_000
    while (!existsSync(path.join(dir, 'term-marker')) && Date.now() < markerDeadline) {
      await new Promise(resolve => setTimeout(resolve, 50))
    }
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

describe('the bootstrap marker is real', () => {
  /** `src-tauri/src/lib.rs`, read once per case. */
  async function libSource() {
    const { readFileSync } = await import('node:fs')
    const path = await import('node:path')
    const root = path.resolve(import.meta.dirname, '../../..')
    return readFileSync(path.join(root, 'src-tauri/src/lib.rs'), 'utf8')
  }

  /**
   * The index of the first line that is both a `tracing::info!` call and carries the
   * marker **as a format string**.
   *
   * ## Why the marker is looked up as code and not as text
   *
   * The first version used `source.indexOf(marker)`, and the marker text also appears in
   * the doc comment above the line — so the assertion compared the **comment's** position
   * with the recovery call and passed wherever the real `tracing::info!` was. Measured:
   * moving the log line above the recovery call left the test green.
   *
   * A line is the anchor because `tracing::info!` spans one line here; matching on the
   * call plus the quoted format string is what distinguishes it from prose.
   */
  function markerLineOffset(source, marker) {
    const lines = source.split('\n')
    const index = lines.findIndex(
      line =>
        line.includes('tracing::info!') &&
        line.includes('"startup-recovery"'),
    )
    if (index < 0) return -1
    return lines.slice(0, index).join('\n').length
  }

  it('the line the restart waits for still exists in the Rust setup hook', async () => {
    /*
     * `restartApplication` waits for `STARTUP_LOG_MARKER` in the restarted app's stdout.
     * If the log line is renamed, that wait spends its whole 60-second deadline and then
     * reports 「the startup log line never appeared」 — which reads like a product startup
     * failure. This turns a rename into a one-line failure naming the cause.
     */
    const source = await libSource()
    assert.ok(
      markerLineOffset(source, STARTUP_LOG_MARKER) >= 0,
      `src-tauri/src/lib.rs no longer logs "${STARTUP_LOG_MARKER}" from a tracing::info! ` +
        'call. Update STARTUP_LOG_MARKER in app-restart.mjs together with the product, or ' +
        'the restart case will time out and blame the application.',
    )
  })

  it('the marker is written after recovery, not before it', async () => {
    /*
     * The marker is only evidence of bootstrap if it is reached **after** the recovery gate.
     * `tauri app starting up` is the counter-example: it is printed before
     * `startup_recovery_locked`, so it appears on an app whose database was never opened.
     */
    const source = await libSource()
    const markerAt = markerLineOffset(source, STARTUP_LOG_MARKER)
    const recoveryAt = source.indexOf('startup_recovery_locked(')
    assert.ok(markerAt >= 0, 'the tracing::info! line carrying the marker must exist')
    assert.ok(recoveryAt > 0, 'the recovery call must exist')
    assert.ok(
      markerAt > recoveryAt,
      'the startup marker is emitted before the recovery call, so it proves only that ' +
        '`setup` was reached — not that recovery ran. Move the log line after the call.',
    )
  })
})

describe('the bootstrap wait against a real binary', () => {
  /*
   * ## Why this is opt-in and not part of the default suite
   *
   * It starts a real Tauri binary, which needs a build that exists on this machine only —
   * `GUI_E2E_BINARY` or the default release path. The suite's other cases are pure logic and
   * must run anywhere; this one is skipped when there is no binary, with the reason in the
   * skip message rather than a silent pass.
   *
   * What it proves is the half the unit tests cannot: that the marker this module waits for
   * is actually printed by the application, at the moment the check expects it.
   */
  const binary = process.env.GUI_E2E_BINARY ?? path.resolve(
    import.meta.dirname,
    '../../../src-tauri/target/release/terminal',
  )
  it(
    'a restarted binary reports its own startup instead of just staying alive',
    { skip: !existsSync(binary) ? `no binary at ${binary}` : false },
    async () => {
      const home = mkdtempSync(path.join(os.tmpdir(), 'rc-restart-boot-'))
      scratch.push(home)
      const profile = await import('../../../scripts/gui-e2e-platform.mjs')
      const env = profile.isolatedProfileEnv(home)
      for (const dir of [home, env.APPDATA, env.LOCALAPPDATA, env.XDG_CONFIG_HOME]) {
        if (typeof dir === 'string' && dir !== '') mkdirSync(dir, { recursive: true })
      }
      const result = await restartApplication({
        binaryPath: binary,
        profileEnv: {
          HOME: home,
          TERMINAL_GUI_E2E_CONFIG_DIR: env.TERMINAL_GUI_E2E_CONFIG_DIR,
          /*
           * The restarted app is not launched by wdio, so it does not inherit the service's
           * `RUST_LOG`. Without this it runs at the default filter — measured — and the line
           * the check waits for is dropped while the app logs plenty of other things.
           */
          RUST_LOG: 'info',
        },
      })
      children.push({ kill: () => result.reap?.() })
      assert.equal(result.restarted, true, result.reason ?? '')
      assert.equal(
        result.bootstrap?.reached,
        true,
        `the restarted binary never printed its startup line: ${result.bootstrap?.reason ?? ''}`,
      )
    },
  )
})

describe('waitForRestoredHost', () => {
  /** A SQLite file with a hosts table, created empty. */
  async function freshDatabase() {
    const { DatabaseSync } = await import('node:sqlite')
    const dir = mkdtempSync(path.join(os.tmpdir(), 'restore-wait-'))
    scratch.push(dir)
    const file = path.join(dir, 'terminal.db')
    const db = new DatabaseSync(file)
    db.exec('CREATE TABLE hosts (id TEXT, name TEXT, hostname TEXT, port INTEGER)')
    db.close()
    return { file, dir }
  }

  async function insertHost(file, host) {
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(file)
    db.prepare('INSERT INTO hosts VALUES (?, ?, ?, ?)').run(host.id, host.name, host.hostname, host.port)
    db.close()
  }

  it('finds a row that appears after the first read', async () => {
    /*
     * ## The measured shape
     *
     * On `windows-latest` the restarted app had printed its startup line but not yet opened
     * the database when the case read the file once — so a restore that worked was reported
     * as `the probe host is not in the database after the restart`. macOS and Linux happened
     * to be fast enough, which is why one platform failed and two did not.
     *
     * This case makes the late appearance explicit rather than hoping for it: the row lands
     * after 1.2 s, well past the first poll.
     */
    const { file } = await freshDatabase()
    const notes = []
    setTimeout(() => {
      void insertHost(file, { id: 'probe-1', name: 'Restore Probe', hostname: '127.0.0.1', port: 22 })
    }, 1_200)
    const found = await waitForRestoredHost(file, 'probe-1', notes, { timeoutMs: 15_000 })
    assert.ok(found, 'the poll must see a row that appears after its first attempt')
    assert.equal(found.name, 'Restore Probe')
    assert.ok(notes.some(n => n.startsWith('post-restart hosts')), 'the read must be recorded')
  })

  it('returns undefined for a host that never appears, after the deadline', async () => {
    /*
     * The other direction, and the reason this is not a way to make a broken restore pass:
     * a host that was not restored is still reported missing. The deadline is the only
     * difference from the immediate read — the verdict is the same.
     */
    const { file } = await freshDatabase()
    await insertHost(file, { id: 'other', name: 'Some Other Host', hostname: 'h', port: 22 })
    const notes = []
    const found = await waitForRestoredHost(file, 'probe-1', notes, { timeoutMs: 1_200 })
    assert.equal(found, undefined)
    assert.ok(
      notes.some(n => n.includes('Some Other Host')),
      'a failure must say what was there instead, or the reader cannot tell an empty ' +
        'database from a wrong one',
    )
  })
})
