/**
 * Finding processes on Windows, for the two cases that need it.
 *
 * ## What was missing, and what it cost
 *
 * Two separate user-facing capabilities were recorded as NOT_RUN on `windows-latest`,
 * both for the same reason — the harness could not name a process:
 *
 *   `rc-task23` × 4 cases   "this platform cannot drop a session — session discovery uses
 *                            `ps`, which this platform does not have"
 *   `rc-task04`             "the application could not be restarted — process discovery is
 *                            not implemented on this platform"
 *
 * Neither is a missing platform capability. Windows has process enumeration; the harness
 * simply never implemented it. The task book calls this out directly: "Windows 不能再因为
 * 缺失 fixture 而将所有核心 SSH 场景标记 PARTIAL".
 *
 * ## Why PowerShell and not `wmic`
 *
 * Measured on this runner (`process-sampler-windows.mjs`): `wmic` is **not on `PATH`** and
 * is deprecated. Every helper here goes through `powershell.exe` with
 * `-NoProfile -NonInteractive`, the same invocation the sampler already uses, so there is
 * one Windows process mechanism in the codebase rather than two.
 *
 * ## Why the output is JSON
 *
 * `Get-CimInstance` prints a table whose columns wrap at console width. Parsing that works
 * until a path or a command line is long enough to wrap, and then it silently returns a
 * truncated value. `ConvertTo-Json -Compress` is one line and one shape.
 */
import { execFileSync } from 'node:child_process'

/** `powershell.exe` with the flags that keep it from loading a profile or prompting. */
export function powershellArgs(script) {
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script]
}

/**
 * The PowerShell that lists every process with its parent and command line.
 *
 * `Win32_Process` rather than `Get-Process`, because `Get-Process` has no parent id and
 * no command line — and the session walk below needs both: "is this sshd child descended
 * from *our* listener" is the whole relationship the macOS `ps` version reads.
 *
 * `CommandLine` is null for processes the caller cannot read. That is expected for other
 * users' processes and is left as null rather than filtered here, so the caller decides.
 */
export function processListScript() {
  return [
    '$ErrorActionPreference = "Stop"',
    'Get-CimInstance Win32_Process | ForEach-Object {',
    '  [pscustomobject]@{',
    '    pid = $_.ProcessId',
    '    ppid = $_.ParentProcessId',
    '    name = $_.Name',
    '    executable = $_.ExecutablePath',
    '    startTime = $_.CreationDate',
    '    command = $_.CommandLine',
    '  }',
    '} | ConvertTo-Json -Compress',
  ].join('\n')
}

/**
 * Parse `processListScript`'s output.
 *
 * `ConvertTo-Json` emits a bare object rather than an array when there is exactly one
 * match — a shape that has bitten every PowerShell consumer that assumed an array.
 */
export function parseProcessList(stdout) {
  if (typeof stdout !== 'string' || stdout.trim() === '') return []
  let parsed
  try {
    parsed = JSON.parse(stdout.trim())
  } catch {
    return []
  }
  const list = Array.isArray(parsed) ? parsed : [parsed]
  const rows = []
  for (const entry of list) {
    if (entry === null || typeof entry !== 'object') continue
    const pid = Number(entry.pid)
    const ppid = Number(entry.ppid)
    if (!Number.isInteger(pid) || pid <= 0) continue
    rows.push({
      pid,
      ppid: Number.isInteger(ppid) ? ppid : 0,
      name: typeof entry.name === 'string' ? entry.name : '',
      executable: typeof entry.executable === 'string' ? entry.executable : '',
      startTime:
        entry.startTime === null || entry.startTime === undefined
          ? null
          : String(entry.startTime),
      command: typeof entry.command === 'string' ? entry.command : '',
    })
  }
  return rows
}

/**
 * Every process whose parent chain reaches `rootPid`.
 *
 * The walk is the same relationship the macOS version reads from `ps -o ppid=`: a session
 * child's parent is not the listener, it is an intermediate `[priv]` wrapper, so matching
 * the listener's direct children would find nothing. Walking up to a bound is what makes
 * "descended from our daemon" true regardless of how many wrappers OpenSSH inserts.
 *
 * `maxDepth` is a cycle guard: a parent table read while processes are exiting can contain
 * a pid reused by a child, and an unbounded walk would loop forever.
 */
export function descendantsOf(rows, rootPid, maxDepth = 16) {
  const byPid = new Map(rows.map(row => [row.pid, row]))
  return rows.filter(row => {
    if (row.pid === rootPid) return false
    let current = byPid.get(row.pid)
    for (let depth = 0; depth < maxDepth && current !== undefined; depth += 1) {
      if (current.ppid === rootPid) return true
      current = byPid.get(current.ppid)
    }
    return false
  })
}

/** Run one PowerShell script and return its stdout, or a reason it did not. */
export function runPowershell(script, { exec = execFileSync, timeoutMs = 20_000 } = {}) {
  try {
    const stdout = exec('powershell.exe', powershellArgs(script), {
      encoding: 'utf8',
      timeout: timeoutMs,
      // The runner's console is not this script's concern, and stderr noise from
      // PowerShell's progress stream would otherwise reach the suite's log.
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return { ok: true, stdout: String(stdout) }
  } catch (error) {
    return { ok: false, reason: error?.message ?? String(error) }
  }
}

/**
 * Kill every process descended from `rootPid` whose command line matches `pattern`.
 *
 * Returns what it killed and what it skipped, so a caller can tell "the platform cannot do
 * this" from "there was nothing to kill" — the distinction `dropSessions` was fixed to
 * make on the macOS side.
 *
 * `process.kill` on Windows maps `SIGKILL` to `TerminateProcess`, which is the only
 * available semantic there; there is no signal delivery to opt into.
 */
export function killMatching(rootPid, pattern, { exec = execFileSync } = {}) {
  const listing = runPowershell(processListScript(), { exec })
  if (!listing.ok) {
    return { supported: false, killed: 0, reason: `PowerShell could not list processes: ${listing.reason}` }
  }
  const rows = parseProcessList(listing.stdout)
  if (rows.length === 0) {
    return { supported: false, killed: 0, reason: 'PowerShell returned no processes' }
  }
  const candidates = descendantsOf(rows, rootPid).filter(row => pattern.test(row.command))
  let killed = 0
  for (const row of candidates) {
    try {
      process.kill(row.pid, 'SIGKILL')
      killed += 1
    } catch {
      // It exited between the listing and the kill.
    }
  }
  return { supported: true, killed, candidates: candidates.map(row => row.pid) }
}
