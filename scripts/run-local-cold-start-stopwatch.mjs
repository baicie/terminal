import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseShellProbeResult } from './run-terminal-shell-probe.mjs'
import { computeSourceFingerprint } from './check-verification-evidence.mjs'
import { execFileSync } from 'node:child_process'
import {
  MEASUREMENT_DIRECTORY_CLEANUP_OPTIONS,
  runColdStartStopwatch,
} from './run-cold-start-stopwatch.mjs'

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..')
export const DEFAULT_TIMEOUT_MS = 10_000
export const DEFAULT_CASE = 'cat-eof'
const PROBE_ENVIRONMENT_KEYS = [
  'ENV',
  'BASH_ENV',
  'PROMPT_COMMAND',
  'CDPATH',
  'ZDOTDIR',
  'TERMINAL_SHELL_PROBE_SSH_CONFIG_PATH',
]

const defaultDependencies = {
  mkdtemp,
  readFile,
  rm,
  runStopwatch: runColdStartStopwatch,
  tempDirectory: os.tmpdir(),
  platform: process.platform,
}

function absolute(value, label) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) {
    throw new Error(`${label} must be an absolute path`)
  }
  return value
}

export function createLocalColdStartNonce() {
  return `local_${randomBytes(12).toString('hex')}`
}

/**
 * A stable commit SHA when git is unavailable or HEAD is not a full SHA.
 *
 * The provenance contract requires 40 lowercase hex characters. Returning an
 * abbreviated value, a symbolic ref, or `null` makes the report look complete
 * while failing the very binding it exists for, so an unresolved value stays
 * `null` and the summarizer's `--expected-source-sha` check refuses it.
 */
export function fullSourceSha(value) {
  return typeof value === 'string' && /^[a-f0-9]{40}$/.test(value)
    ? value
    : null
}

function parseArguments(argv) {
  const option = name =>
    argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined
  const timeout = option('--timeout-ms')
  return {
    appPath: option('--app-path'),
    caseName: option('--case') ?? DEFAULT_CASE,
    ...(timeout === undefined ? {} : { timeoutMs: Number(timeout) }),
  }
}

/**
 * Measures the instrumented local terminal path from app spawn to a marker
 * produced only after the frontend sends a nonce command through xterm,
 * session_write and the local PTY, then receives the marker back. The marker
 * file is created by the Rust probe command after that PTY output is parsed.
 */
export async function runLocalColdStartStopwatch({
  appPath,
  caseName = DEFAULT_CASE,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  environment = process.env,
  dependencies: overrides = {},
} = {}) {
  const dependencies = { ...defaultDependencies, ...overrides }
  if (dependencies.platform !== 'darwin') {
    throw new Error('local cold-start stopwatch is supported on macOS only')
  }
  if (caseName !== DEFAULT_CASE) {
    throw new Error(`local cold-start stopwatch only supports ${DEFAULT_CASE}`)
  }
  const shell = path.basename(
    environment.TERMINAL_DEFAULT_SHELL ?? environment.SHELL ?? '/bin/bash',
  )
  if (shell !== 'bash' && shell !== 'zsh') {
    throw new Error(
      `local cold-start stopwatch shell '${shell}' has no posix probe dialect; expected bash/zsh`,
    )
  }
  const executable = absolute(appPath, 'local cold-start stopwatch app path')
  const sourceFingerprint = await computeSourceFingerprint()
  let sourceSha = null
  try {
    sourceSha = fullSourceSha(
      execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: PROJECT_ROOT,
        encoding: 'utf8',
      }).trim(),
    )
  } catch {
    sourceSha = null
  }
  const runDirectory = await dependencies.mkdtemp(
    path.join(dependencies.tempDirectory, 'terminal-local-cold-'),
  )
  const nonce = createLocalColdStartNonce()
  const shellPath =
    environment.TERMINAL_DEFAULT_SHELL ?? environment.SHELL ?? '/bin/bash'
  const resultPath = path.join(runDirectory, 'shell-probe-result.json')
  const markerPath = path.join(runDirectory, 'terminal-ready.marker')
  const markerContent = `TERMINAL_LOCAL_COLD_START_${nonce}`
  const probeEnvironment = {
    ...environment,
    TERMINAL_SHELL_PROBE: '1',
    TERMINAL_SHELL_PROBE_CASE: caseName,
    TERMINAL_SHELL_PROBE_DIALECT: 'posix',
    TERMINAL_SHELL_PROBE_NONCE: nonce,
    TERMINAL_SHELL_PROBE_RESULT_PATH: resultPath,
    TERMINAL_SHELL_PROBE_MARKER_PATH: markerPath,
    TERMINAL_SHELL_PROBE_MARKER_CONTENT: markerContent,
    // Bind the backend's shell selection to the dialect checked above. This
    // prevents a stale host override such as fish or PowerShell from being
    // reintroduced when the stopwatch merges process.env.
    TERMINAL_DEFAULT_SHELL: shellPath,
  }
  for (const key of PROBE_ENVIRONMENT_KEYS) delete probeEnvironment[key]
  try {
    const stopwatch = await dependencies.runStopwatch({
      appPath: executable,
      timeoutMs,
      axProbe: 'native',
      readinessMode: 'local',
      readinessTarget: 'terminal',
      homeDirectory: runDirectory,
      markerPath,
      markerContent,
      nonce,
      environment: probeEnvironment,
      unsetEnvironmentKeys: PROBE_ENVIRONMENT_KEYS,
      dependencies: {
        ...dependencies,
        sourceSha,
        sourceFingerprint,
      },
    })
    const probeResult = parseShellProbeResult(
      await dependencies.readFile(resultPath, 'utf8'),
      caseName,
    )
    return {
      ...stopwatch,
      caseName,
      marker: markerContent,
      markerPath,
      nonce,
      probeResult,
    }
  } finally {
    await dependencies.rm(runDirectory, MEASUREMENT_DIRECTORY_CLEANUP_OPTIONS)
  }
}

/**
 * The build-variant hint for a readiness failure, or `null` when it does not apply.
 *
 * ## Why this is a function and not three lines in the catch
 *
 * The sentence it produces is the whole point: when the binary was built without
 * `VITE_TERMINAL_SMOKE_BUILD=1`, `loadShellProbeRoot` throws
 * `'Terminal shell probe UI is not included in this build'`, bootstrap's fail-closed
 * path swallows it, and the stopwatch reports
 * `the front end evaluated but never reached db ready`.
 *
 * That message describes the *symptom of a build variant* and sends the reader
 * everywhere except the build. Measured cost: first diagnosed as a timeout (25 s still
 * failed), then as a database-path problem (a manual launch with the same HOME reached
 * `terminal-mounted` and `session-created` normally), then as a missing
 * `TERMINAL_SHELL_PROBE` variable — which this script already sets.
 *
 * Extracted so a test can assert the hint is produced for the messages that mean it,
 * and **not** produced for a genuine slow start, where it would be a false lead.
 */
export function probeBuildHint(message) {
  const readinessFailure = /never reached db ready|never reached terminal readiness/.test(message)
  if (!readinessFailure) return null
  return (
    '\nThe probe never wrote its result. A common cause is a binary built ' +
    'without the probe UI:\n' +
    '  VITE_TERMINAL_SMOKE_BUILD=1 pnpm tauri build --no-bundle -- --features custom-protocol,smoke-probe\n' +
    '`loadShellProbeRoot` throws when that flag is absent, and the throw is ' +
    'swallowed into the readiness timeout above.'
  )
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isDirectRun) {
  const options = parseArguments(process.argv.slice(2))
  if (!options.appPath) {
    console.error('local cold-start stopwatch requires --app-path')
    process.exitCode = 1
  } else {
    runLocalColdStartStopwatch(options)
      .then(result => console.log(JSON.stringify(result, null, 2)))
      .catch(error => {
        const message = error instanceof Error ? error.message : String(error)
        console.error(message)
        const hint = probeBuildHint(message)
        if (hint !== null) console.error(hint)
        process.exitCode = 1
      })
  }
}
