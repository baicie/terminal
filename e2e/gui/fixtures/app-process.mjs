/**
 * Which application processes belong to this run.
 *
 * ## Why a binary path is not an owner
 *
 * The old restart helper killed every process whose command line contained the binary
 * path. A developer with the same build open in another window, or a second harness
 * running in parallel, would be killed by a test that never started them.
 *
 * The harness now gives every spawned app a unique command-line marker:
 *
 *     --gui-e2e-owner=<runId>/<invocation>
 *
 * Discovery requires that marker *and* the binary path. Before any signal, the process is
 * looked up again and its pid, start time, executable and marker are compared with the
 * record that was selected. A reused pid therefore fails the identity check instead of
 * receiving a signal meant for an exited app.
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import * as windowsProcess from './windows-process.mjs'

/** The command-line flag the app receives. Unknown arguments are ignored by `run()`. */
export function ownerArgument(ownerId) {
  return `--gui-e2e-owner=${ownerId}`
}

function normalisePath(value) {
  return String(value ?? '')
    .replace(/\\/g, '/')
    .replace(/"/g, '')
    .toLowerCase()
}

function realpathOrSelf(target) {
  try {
    return realpathSync(target)
  } catch {
    return path.resolve(target)
  }
}

/** Parse `ps -ax -o pid=,ppid=,lstart=,comm=,command=` under `LC_ALL=C`. */
export function parseUnixProcessList(stdout) {
  const rows = []
  for (const line of String(stdout ?? '').split('\n')) {
    const match = line
      .trim()
      .match(
        /^(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(\S+)\s+(.*)$/,
      )
    if (match === null) continue
    rows.push({
      pid: Number(match[1]),
      ppid: Number(match[2]),
      startTime: match[3],
      executable: match[4],
      command: match[5],
    })
  }
  return rows
}

/** Enumerate processes without assuming that a failed listing is an empty table. */
export function listProcesses({ exec = execFileSync } = {}) {
  if (process.platform === 'win32') {
    const listing = windowsProcess.runPowershell(
      windowsProcess.processListScript(),
      { exec },
    )
    if (!listing.ok)
      return { supported: false, rows: [], reason: listing.reason }
    const rows = windowsProcess.parseProcessList(listing.stdout)
    return rows.length === 0
      ? { supported: false, rows, reason: 'PowerShell returned no processes' }
      : { supported: true, rows }
  }
  try {
    const stdout = exec(
      'ps',
      ['-ax', '-o', 'pid=,ppid=,lstart=,comm=,command='],
      {
        encoding: 'utf8',
        env: { ...process.env, LC_ALL: 'C' },
        timeout: 20_000,
      },
    )
    return { supported: true, rows: parseUnixProcessList(stdout) }
  } catch (error) {
    return {
      supported: false,
      rows: [],
      reason: error?.message ?? String(error),
    }
  }
}

/**
 * Select only rows carrying this run's owner marker and executable.
 *
 * Exported so the rule is tested against literal process tables instead of by killing
 * whatever happens to be running on the machine.
 */
export function selectOwnedProcesses(rows, { binaryPath, ownerId }) {
  const marker = ownerArgument(ownerId)
  const requestedBinary = normalisePath(binaryPath)
  const resolvedBinary = normalisePath(realpathOrSelf(binaryPath))
  return rows.filter(row => {
    if (!String(row.command ?? '').includes(marker)) return false
    const executable = normalisePath(row.executable)
    const command = normalisePath(row.command)
    return (
      executable === requestedBinary ||
      executable === resolvedBinary ||
      command.includes(requestedBinary) ||
      command.includes(resolvedBinary)
    )
  })
}

function hashBinary(binaryPath) {
  try {
    return createHash('sha256').update(readFileSync(binaryPath)).digest('hex')
  } catch {
    return null
  }
}

/**
 * Discover the app processes this run owns, with the identity needed to stop them.
 */
export function findOwnedAppProcesses({
  binaryPath,
  ownerId,
  profileId,
  exec = execFileSync,
} = {}) {
  if (typeof binaryPath !== 'string' || binaryPath === '') {
    return {
      supported: false,
      processes: [],
      reason: 'no application binary path was given',
    }
  }
  if (typeof ownerId !== 'string' || ownerId === '') {
    return {
      supported: false,
      processes: [],
      reason:
        'no GUI_E2E_OWNER_ID was given; refusing to discover processes by binary path',
    }
  }
  const listing = listProcesses({ exec })
  if (!listing.supported) {
    return { supported: false, processes: [], reason: listing.reason }
  }
  const binarySha256 = hashBinary(binaryPath)
  const processes = selectOwnedProcesses(listing.rows, {
    binaryPath,
    ownerId,
  }).map(row => ({
    pid: row.pid,
    processStartTime: row.startTime ?? null,
    executablePath: row.executable ?? null,
    binarySha256,
    profileId: profileId ?? null,
    ownerRunId: ownerId,
    command: row.command ?? '',
  }))
  return { supported: true, processes }
}

/**
 * The one live process this invocation owns, for tests that must focus it.
 *
 * Returns a structured failure instead of a pid when zero or several processes
 * match: activating a process by binary path alone could focus another run.
 */
export function findOwnedAppPid({ binaryPath, ownerId, exec = execFileSync }) {
  const found = findOwnedAppProcesses({ binaryPath, ownerId, exec })
  if (!found.supported) {
    return { ok: false, pid: null, reason: found.reason }
  }
  if (found.processes.length === 0) {
    return { ok: false, pid: null, reason: 'no owned application process is running' }
  }
  if (found.processes.length > 1) {
    return {
      ok: false,
      pid: null,
      reason: `${found.processes.length} owned application processes are running`,
    }
  }
  return { ok: true, pid: found.processes[0].pid, reason: null }
}

/**
 * Find the single running process for a binary when the launcher did not add the
 * owner marker (the WebDriver service starts the app without extra argv).
 *
 * This is deliberately stricter than "first match": zero or multiple processes
 * are both refused, because focusing the wrong app would make a screenshot
 * describe another invocation.
 */
export function findSingleBinaryPid({ binaryPath, exec = execFileSync }) {
  if (typeof binaryPath !== 'string' || binaryPath === '') {
    return { ok: false, pid: null, reason: 'no application binary path was given' }
  }
  const listing = listProcesses({ exec })
  if (!listing.supported) {
    return { ok: false, pid: null, reason: listing.reason }
  }
  const requested = normalisePath(binaryPath)
  const resolved = normalisePath(realpathOrSelf(binaryPath))
  const matches = listing.rows.filter(row => {
    const executable = normalisePath(row.executable)
    const command = normalisePath(row.command)
    return (
      executable === requested ||
      executable === resolved ||
      command.includes(requested) ||
      command.includes(resolved)
    )
  })
  if (matches.length === 0) {
    return { ok: false, pid: null, reason: 'the application binary is not running' }
  }
  if (matches.length > 1) {
    return {
      ok: false,
      pid: null,
      reason: `${matches.length} processes run this binary; refusing to choose one`,
    }
  }
  return { ok: true, pid: matches[0].pid, reason: null }
}

/**
 * Re-read one process and compare every identity field before signalling it.
 *
 * A missing start time is a failure, not a wildcard: the whole point is to refuse when
 * the same pid now names a different process.
 */
export function verifyOwnedProcess(identity, { exec = execFileSync } = {}) {
  if (
    identity === null ||
    typeof identity !== 'object' ||
    !Number.isInteger(identity.pid) ||
    typeof identity.processStartTime !== 'string'
  ) {
    return {
      same: false,
      reason: 'the recorded process identity is incomplete',
    }
  }
  const listing = listProcesses({ exec })
  if (!listing.supported) return { same: false, reason: listing.reason }
  const current = listing.rows.find(row => row.pid === identity.pid)
  if (current === undefined)
    return { same: false, reason: 'the process is gone' }
  if (current.startTime !== identity.processStartTime) {
    return {
      same: false,
      reason:
        `pid ${identity.pid} now has start time ${current.startTime ?? '(none)'}, ` +
        `not ${identity.processStartTime}`,
    }
  }
  if (
    !String(current.command ?? '').includes(ownerArgument(identity.ownerRunId))
  ) {
    return {
      same: false,
      reason: `pid ${identity.pid} no longer carries this run's marker`,
    }
  }
  if (
    normalisePath(current.executable) !== normalisePath(identity.executablePath)
  ) {
    return {
      same: false,
      reason: `pid ${identity.pid} now names a different executable`,
    }
  }
  return { same: true, current }
}

/** Wait for the normal wdio teardown to leave no application process behind. */
export async function waitForOwnedProcessesGone({
  binaryPath,
  ownerId,
  profileId,
  exec = execFileSync,
  timeoutMs = 5_000,
} = {}) {
  const deadline = Date.now() + timeoutMs
  let latest = findOwnedAppProcesses({ binaryPath, ownerId, profileId, exec })
  while (
    latest.supported &&
    latest.processes.length > 0 &&
    Date.now() < deadline
  ) {
    await new Promise(resolve => setTimeout(resolve, 100))
    latest = findOwnedAppProcesses({ binaryPath, ownerId, profileId, exec })
  }
  return {
    supported: latest.supported,
    gone: latest.supported && latest.processes.length === 0,
    processes: latest.processes,
    reason: latest.reason,
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function waitForExit(pid, deadlineMs) {
  while (isAlive(pid) && Date.now() < deadlineMs) {
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  return !isAlive(pid)
}

/**
 * Stop processes this run owns, revalidating each one immediately before a signal.
 *
 * Normal wdio teardown closes the app; this is the fail-closed fallback for a runner
 * that has to cross a stage boundary. It never searches by binary path alone.
 */
export async function stopOwnedAppProcesses({
  binaryPath,
  ownerId,
  profileId,
  exec = execFileSync,
  graceMs = 10_000,
  killMs = 5_000,
} = {}) {
  const found = findOwnedAppProcesses({ binaryPath, ownerId, profileId, exec })
  if (!found.supported) return { ...found, stopped: [] }
  const stopped = []
  for (const identity of found.processes) {
    const before = verifyOwnedProcess(identity, { exec })
    if (!before.same) {
      stopped.push({ ...identity, signalled: false, reason: before.reason })
      continue
    }
    try {
      process.kill(identity.pid, 'SIGTERM')
    } catch {
      stopped.push({ ...identity, signalled: false, reason: 'already gone' })
      continue
    }
    if (await waitForExit(identity.pid, Date.now() + graceMs)) {
      stopped.push({ ...identity, signalled: true, forced: false })
      continue
    }
    const beforeKill = verifyOwnedProcess(identity, { exec })
    if (!beforeKill.same) {
      stopped.push({
        ...identity,
        signalled: true,
        forced: false,
        reason: beforeKill.reason,
      })
      continue
    }
    try {
      process.kill(identity.pid, 'SIGKILL')
    } catch {
      // It exited between the check and the signal.
    }
    const gone = await waitForExit(identity.pid, Date.now() + killMs)
    stopped.push({ ...identity, signalled: true, forced: true, gone })
  }
  return {
    supported: true,
    stopped,
    allGone: stopped.every(
      entry => entry.gone !== false && entry.reason !== 'survived SIGKILL',
    ),
  }
}
