// Restarting the real application, as the task book's Phase E requires.
//
// ## Why re-reading the database is not a restart
//
// `rc-task04` asserted the restored state by re-reading `terminal.db` from the test
// process, and said so: "the one thing this cannot claim is the app's own startup path
// over the restored file." That is the part the restore contract actually turns on — the
// recovery state machine runs at startup, the migration marker is read then, and a
// process that never restarted never exercised any of it.
//
// So this module kills the running app and starts the binary again against the same
// isolated profile. What it proves is exactly what the task asks:
//
//   * the previous process is **gone** (not just disconnected from WebDriver),
//   * a new process is **running** from the same binary,
//   * the profile it opens is the same one, and
//   * the database is readable by a fresh process.
//
// ## What it cannot do
//
// The WebDriver session belongs to the process the service launched. Killing that process
// ends the session, so the restarted app is verified through its **files and exit codes**
// rather than through a new WebDriver session. Saying otherwise would be claiming the
// suite drove a UI it had no driver for.
//
// That boundary is the same one every other case in this repository draws: the assertion
// is on what was observed, and the part that was not observed is named.

import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import process from 'node:process'
import * as windowsProcessModule from './windows-process.mjs'

/** How long a restarted app gets to reach its first database read. */
const STARTUP_DEADLINE_MS = 60_000

/**
 * The line the Rust `setup` hook writes **after** the recovery state machine returned.
 *
 * ## Why not `tauri app starting up`
 *
 * That line is printed before `startup_recovery_locked`, so it appears on an app whose
 * database was never opened and on one blocked at a manual-recovery gate. Waiting for it
 * would prove "the process reached `setup`" and call it "the application started" — the
 * exact conflation this marker exists to avoid.
 *
 * `startup-recovery state=` is written once the verdict has been stored, and `app-
 * restart.test.mjs` asserts it appears *after* the recovery call in `lib.rs`, so a
 * reordering fails that test instead of quietly weakening the restart evidence.
 */
export const STARTUP_LOG_MARKER = 'startup-recovery state='

/**
 * The app process, found by its binary path inside this run's isolated profile.
 *
 * `pgrep -f` on macOS and Linux; the Windows path is not implemented, and is reported as
 * such rather than returning an empty list that would read as "no process running".
 */
function findAppProcesses(binaryPath) {
  if (process.platform === 'win32') {
    /*
     * ## Windows has this; the harness did not implement it
     *
     * Returning `supported: false` here is what made `rc-task04-restore` record
     * `NOT_RUN: the application could not be restarted — process discovery is not
     * implemented on this platform`. The platform is not the limit: `Win32_Process` carries
     * both the executable path and the command line, which is all the `pgrep -f` version
     * matches on.
     *
     * The match is on the normalised lower-cased command line containing the binary path,
     * mirroring `pgrep -f`. A Windows path appears in `CommandLine` with backslashes and in
     * whatever case the launcher used, so both sides are normalised before comparing.
     */
    const { parseProcessList, processListScript, runPowershell } = windowsProcessModule
    const listing = runPowershell(processListScript())
    if (!listing.ok) {
      return { supported: false, processes: [], reason: listing.reason }
    }
    const needle = normaliseWindowsPath(binaryPath)
    const processes = parseProcessList(listing.stdout)
      .filter(row => row.pid !== process.pid)
      .filter(row => normaliseWindowsPath(row.command).includes(needle))
      .map(row => row.pid)
    return { supported: true, processes }
  }
  try {
    const output = execFileSync('pgrep', ['-f', binaryPath], { encoding: 'utf8' })
    const processes = output
      .split('\n')
      .map(line => Number.parseInt(line.trim(), 10))
      .filter(pid => Number.isInteger(pid) && pid > 0 && pid !== process.pid)
    return { supported: true, processes }
  } catch (error) {
    // `pgrep` exits 1 when nothing matches, which is a real answer: no process.
    if (error?.status === 1) return { supported: true, processes: [] }
    throw error
  }
}

/**
 * Lower-case and forward-slash a Windows path, for comparing what `CommandLine` prints.
 *
 * A launcher may write `C:\Program Files\Terminal\terminal.exe` or
 * `"c:/program files/terminal/terminal.exe"`, and neither is guaranteed to match the path
 * the harness built. Normalising both sides is the only comparison that holds.
 */
export function normaliseWindowsPath(value) {
  return String(value ?? '')
    .replace(/\\/g, '/')
    .replace(/"/g, '')
    .toLowerCase()
}

/** Whether a pid is still alive, without sending it a signal that could kill it. */
function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * Stop the running app and start it again from the same binary and profile.
 *
 * Returns a record of what was actually observed at each step, so a caller can assert on
 * it rather than on a boolean this module decided.
 */
export async function restartApplication({
  binaryPath,
  profileEnv,
  /** Called with the new child so a caller can attach log capture. */
  onSpawn,
  /**
   * Stop the running app and report what was stopped, without starting a replacement.
   *
   * Used by the tests of the stop half: a caller that only wants to know "did the old
   * process really go" should not have to wait out the startup deadline of a replacement
   * it never needed.
   */
  stopOnly = false,
} = {}) {
  const binary = binaryPath ?? process.env.GUI_E2E_BINARY
  if (binary === undefined || binary === '') {
    return { restarted: false, reason: 'GUI_E2E_BINARY is unset; this build cannot be restarted' }
  }
  if (!existsSync(binary)) {
    return { restarted: false, reason: `${binary} does not exist` }
  }

  const before = findAppProcesses(binary)
  if (!before.supported) {
    return { restarted: false, reason: 'process discovery is not implemented on this platform' }
  }

  /*
   * SIGTERM first, then SIGKILL, and the pause between them is a *wait*, not a sleep:
   * each round checks whether the process is gone. A fixed sleep either wastes time or
   * races, and which one it does depends on the machine.
   */
  const stopped = []
  for (const pid of before.processes) {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      // Already gone between the pgrep and the signal. That is the outcome we wanted.
    }
    const deadline = Date.now() + 10_000
    while (isAlive(pid) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    if (isAlive(pid)) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // Raced with its own exit.
      }
      const killDeadline = Date.now() + 5_000
      while (isAlive(pid) && Date.now() < killDeadline) {
        await new Promise(resolve => setTimeout(resolve, 100))
      }
    }
    stopped.push({ pid, alive: isAlive(pid) })
  }

  if (stopOnly) {
    return { restarted: false, stopOnly: true, stopped, allGone: stopped.every(e => !e.alive) }
  }

  const stillAlive = stopped.filter(entry => entry.alive)
  if (stillAlive.length > 0) {
    return {
      restarted: false,
      reason: `processes survived SIGKILL: ${stillAlive.map(e => e.pid).join(', ')}`,
      stopped,
    }
  }

  /*
   * The environment the app needs is the runner's own isolation environment. Passing it
   * explicitly rather than inheriting `process.env` is what keeps the restarted process
   * inside the throwaway profile: a child that inherited the developer's `HOME` would
   * open the real database while every assertion still passed.
   */
  const child = spawn(binary, [], {
    env: { ...process.env, ...(profileEnv ?? {}) },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: false,
  })
  const logLines = []
  child.stdout?.on('data', chunk => logLines.push(String(chunk)))
  child.stderr?.on('data', chunk => logLines.push(String(chunk)))
  onSpawn?.(child)

  const startedAt = Date.now()
  let exited = null
  child.once('exit', (code, signal) => {
    exited = { code, signal }
  })

  /*
   * ## "The process is alive" is not "the application started"
   *
   * The task book names this directly: 「新进程存活不等于 bootstrap 成功」. A binary that
   * panics in `setup()` keeps a live process for a moment, and one that starts but blocks
   * on its recovery gate is alive while showing a screen the user cannot use — both pass
   * an `isAlive(pid)` check.
   *
   * The evidence used instead is the application's own startup line, written by the Rust
   * `setup` hook **after** `startup_recovery_locked` returned and the recovery verdict was
   * stored:
   *
   *     tracing::info!("tauri app starting up");   src-tauri/src/lib.rs
   *
   * That line is a side effect of the product's own code path, not something the harness
   * can produce, which is what makes it evidence. `app-restart.test.mjs` asserts the marker
   * is still in `lib.rs`, so a rename fails the suite instead of leaving this waiting for a
   * string that will never come.
   */
  /*
   * ## The log is ANSI-coloured, so the marker cannot be matched as plain text
   *
   * Measured on a real restart: the app's `tracing` output carries escape sequences
   * between every token —
   *
   *     \u001b[2mstartup\u001b[0m\u001b[2m:\u001b[0m db bootstrap stage=...
   *
   * so `logs.includes('startup-recovery state=')` never matches even when the line is
   * right there. The first version of this check therefore reported 「the startup log line
   * never appeared」 on a run whose log contained it.
   *
   * Two things follow: the escapes are stripped before matching, and whitespace is
   * collapsed, because `tracing` also inserts colour codes *around* the `=` and the space
   * between the message and its fields.
   */
  const logText = () =>
    logLines
      .join('')
      // CSI sequences: ESC [ … letter. This is the only shape `tracing`'s colour layer emits.
      .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
      .replace(/\s+/g, ' ')

  const bootstrap = await new Promise(resolve => {
    const deadline = Date.now() + STARTUP_DEADLINE_MS
    const poll = () => {
      if (exited !== null) {
        resolve({ reached: false, reason: `the process exited (${JSON.stringify(exited)})` })
        return
      }
      if (logText().includes(STARTUP_LOG_MARKER)) {
        resolve({ reached: true, reason: null })
        return
      }
      if (Date.now() > deadline) {
        resolve({
          reached: false,
          reason:
            `the startup log line never appeared within ${STARTUP_DEADLINE_MS} ms; ` +
            `log tail: ${logText().slice(-600)}`,
        })
        return
      }
      setTimeout(poll, 200)
    }
    setTimeout(poll, 200)
  })

  /*
   * `alive` stays a separate fact: it answers "is the process still there after the
   * deadline", which is a different question from "did the application start". A caller
   * that conflates them reports a bootstrap failure as a crash.
   */
  const alive = isAlive(child.pid)

  return {
    restarted: true,
    newPid: child.pid ?? null,
    bootstrap,
    alive,
    exited,
    startedAt,
    stopped,
    reap() {
      if (child.pid !== undefined && isAlive(child.pid)) {
        try {
          process.kill(child.pid, 'SIGTERM')
        } catch {
          // Already gone.
        }
      }
    },
    log: () => logLines.join(''),
  }
}

/** Read a table from the profile's database with a fresh connection. */
export async function readHostsFromFile(databasePath) {
  const { DatabaseSync } = await import('node:sqlite')
  const database = new DatabaseSync(databasePath, { readOnly: true })
  try {
    return database
      .prepare('SELECT id, name, hostname, port FROM hosts ORDER BY name')
      .all()
      .map(row => ({ id: row.id, name: row.name, hostname: row.hostname, port: row.port }))
  } finally {
    database.close()
  }
}

/** The database file's bytes, for a before/after comparison. */
export function databaseFingerprint(databasePath) {
  if (!existsSync(databasePath)) return null
  return createHash('sha256').update(readFileSync(databasePath)).digest('hex')
}

/**
 * Poll for the restored host row, or `undefined` when it never appears.
 *
 * ## Why a poll and not a sleep, and not a single read
 *
 * The row appears when the restarted app opens the database, which is after its WebView
 * boots — strictly later than the startup line the restart helper waits for. On
 * `windows-latest` (run 46597342767) that gap was long enough that a single immediate read
 * found the pre-restore state and the case failed with `the probe host is not in the
 * database after the restart`, on a restore that had worked.
 *
 * A fixed sleep would encode a guess about how long Windows takes. Polling asks the
 * question the case is actually asking, repeatedly, with a bound — and a restore that
 * genuinely failed still fails, one deadline later.
 *
 * Each attempt opens its own connection: a handle opened before the app wrote its WAL
 * holds the snapshot it started with, so reusing one would never observe the change.
 */
export async function waitForRestoredHost(databaseFile, hostId, notes, { timeoutMs = 60_000 } = {}) {
  const deadline = Date.now() + timeoutMs
  let last = []
  while (Date.now() < deadline) {
    try {
      last = await readHostsFromFile(databaseFile)
    } catch (error) {
      // The file can be mid-replace or locked while the app opens it; that is "not yet".
      last = []
      notes.push(`post-restart read failed: ${error.message}`)
    }
    const found = last.find(host => host.id === hostId)
    if (found !== undefined) {
      notes.push(`post-restart hosts: ${JSON.stringify(last.map(host => host.name))}`)
      return found
    }
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  notes.push(`post-restart hosts: ${JSON.stringify(last.map(host => host.name))}`)
  return undefined
}
