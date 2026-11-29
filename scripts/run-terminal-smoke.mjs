import { execFile as execFileCallback, spawn } from 'node:child_process'
import { createServer as createNetServer } from 'node:net'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { startTerminalSmokeSshd } from './terminal-smoke-sshd.mjs'
import { startTerminalSmokePasswordSshd } from './terminal-smoke-password-sshd.mjs'
import {
  compileMacFrontmostHelper,
  ensureMacProcessFrontmost,
} from './macos-frontmost.mjs'
import { startTerminalSmokeRendererHeartbeat } from './terminal-smoke-renderer-heartbeat.mjs'
import {
  assertKnownScenario,
  compareFailureObservation,
  FAILURE_EXPECTATIONS,
} from './terminal-smoke-failure-scenarios.mjs'
import {
  connectionCountProblems,
  countServerConnections,
  countServerRefusals,
  credentialRefusalProblems,
} from './terminal-smoke-server-dials.mjs'

const execFileAsync = promisify(execFileCallback)

export const APP_TIMEOUT_MS = 210_000
export const CARGO_METADATA_TIMEOUT_MS = 30_000
export const FORCE_KILL_GRACE_MS = 3_000
export const TAURI_BUILD_TIMEOUT_MS = 900_000

const LOAD_BYTES = 8_388_608
const TARGET_COLS = 97
const TARGET_ROWS = 31
const RESIZE_SEQUENCE = [
  { requestedCols: 132, requestedRows: 43, observedCols: 132, observedRows: 43 },
  { requestedCols: 90, requestedRows: 30, observedCols: 90, observedRows: 30 },
  { requestedCols: 120, requestedRows: 40, observedCols: 120, observedRows: 40 },
  { requestedCols: 97, requestedRows: 31, observedCols: 97, observedRows: 31 },
]
const MAX_RESULT_DURATION_MS = 180_000
const FIRST_CONNECTION_DEADLINE_MS = 10_000
const SSH_AGENT_PATH = '/usr/bin/ssh-agent'
const SSH_ADD_PATH = '/usr/bin/ssh-add'
const SSH_KEYGEN = '/usr/bin/ssh-keygen'
const SUPPORTED_AUTH_MODES = ['key', 'password', 'agent', 'cert', 'jump']
const RESULT_KEYS = [
  'afterLoadVisible',
  'durationMs',
  'error',
  'firstConnectionMs',
  'hostWakeSynthesized',
  'loadBytes',
  'loadEndVisible',
  'ok',
  'reconnectObserved',
  'resizeTrace',
  'resizedSizeVisible',
  'resourcesRecovered',
  'roundsCompleted',
  'stage',
  'staleOutputRejected',
  'terminalCols',
  'terminalRows',
  'uniqueSessionCount',
]
const PROFILE_ENVIRONMENT_KEYS = ['ENV', 'BASH_ENV', 'PROMPT_COMMAND', 'CDPATH']
const RECONNECT_CHECKPOINT_TIMEOUT_MS = 30_000
const AGENT_ADD_TIMEOUT_MS = 10_000
const FIXTURE_CLEANUP_GRACE_MS = 5_000
const PROJECT_ROOT = path.resolve(import.meta.dirname, '..')

export function packageManagerCommand(platform = process.platform) {
  return platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
}

export function terminalExecutablePath(
  targetDirectory,
  { release = false, platform = process.platform } = {},
) {
  return path.join(
    targetDirectory,
    release ? 'release' : 'debug',
    platform === 'win32' ? 'terminal.exe' : 'terminal',
  )
}

const defaultDependencies = {
  access,
  createServer: createNetServer,
  execFile: execFileAsync,
  clearTimeout: globalThis.clearTimeout,
  killProcess: process.kill,
  mkdtemp,
  now: Date.now,
  platform: process.platform,
  readFile,
  rm,
  setTimeout: globalThis.setTimeout,
  spawn,
  startSshd: startTerminalSmokeSshd,
  startPasswordSshd: startTerminalSmokePasswordSshd,
  ensureFrontmost: async (pid, runDirectory, dependencies = defaultDependencies) => {
    if (dependencies.platform !== 'darwin') return
    const helper = await compileMacFrontmostHelper(runDirectory, dependencies)
    await ensureMacProcessFrontmost(pid, helper, dependencies)
  },
  startRendererHeartbeat: startTerminalSmokeRendererHeartbeat,
  tempDirectory:
    process.env.TERMINAL_SMOKE_TMP ||
    (process.platform === 'linux' ? os.homedir() : os.tmpdir()),
  writeFile,
}

function invalidResult(message) {
  return new Error(`Invalid terminal smoke result: ${message}`)
}

/**
 * SSH19 — one optional key, and only one.
 *
 * `failureReason` exists only on the failure scenario's result, so folding it into the
 * exact set would force every other case to carry a field it has no meaning for. It is
 * allowed to be present and nothing else is: the set stays exact, minus this one name.
 */
const OPTIONAL_RESULT_KEYS = ['failureReason']

function hasExactKeys(value) {
  const keys = Object.keys(value)
    .filter(key => !OPTIONAL_RESULT_KEYS.includes(key))
    .sort()
  return (
    keys.length === RESULT_KEYS.length &&
    keys.every((key, index) => key === RESULT_KEYS[index])
  )
}

export function parseTerminalSmokeResult(
  serialized,
  { reconnectRequired = false, hostWakeRequired = false, failureRequired = false } = {},
) {
  let value
  try {
    value = JSON.parse(serialized)
  } catch {
    throw invalidResult('result is not valid JSON')
  }

  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    !hasExactKeys(value)
  ) {
    throw invalidResult('unexpected result fields')
  }
  if (value.ok !== true) {
    const stage = typeof value.stage === 'string' ? value.stage : 'unknown'
    const error =
      typeof value.error === 'string' ? value.error : 'no error reported'
    throw invalidResult(`smoke failed at stage ${stage}: ${error}`)
  }
  /*
   * SSH19 — the failure scenario's success looks different on purpose.
   *
   * Every other case ends at `complete` with no error. This one ends at
   * `failure-observed`: the connection correctly never succeeded, and the run passed
   * because the terminal reported a structured reason. Requiring `complete` here would
   * make the scenario impossible to pass.
   */
  if (failureRequired) {
    if (value.stage !== 'failure-observed') {
      throw invalidResult(`expected stage failure-observed, got ${String(value.stage)}`)
    }
    if (value.failureReason === undefined || value.failureReason === null) {
      throw invalidResult(
        'the failure scenario must report why the terminal gave up; a blank pane is the defect it exists to catch',
      )
    }
    return value
  }
  if (value.stage !== 'complete' || value.error !== null) {
    throw invalidResult('smoke did not report a successful completion')
  }
  if (value.loadBytes !== LOAD_BYTES) {
    throw invalidResult(`expected ${LOAD_BYTES} load bytes`)
  }
  const expectedSessionCount = reconnectRequired ? 11 : 10
  if (
    value.roundsCompleted !== 10 ||
    value.uniqueSessionCount !== expectedSessionCount ||
    value.resourcesRecovered !== true
  ) {
    throw invalidResult(
      `expected ${expectedSessionCount} isolated sessions with recovered resources`,
    )
  }
  if (
    value.terminalCols !== TARGET_COLS ||
    value.terminalRows !== TARGET_ROWS
  ) {
    throw invalidResult(`expected terminal size ${TARGET_COLS}x${TARGET_ROWS}`)
  }
  if (
    value.loadEndVisible !== true ||
    value.afterLoadVisible !== true ||
    value.resizedSizeVisible !== true
  ) {
    throw invalidResult('all terminal markers must be visible')
  }
  if (JSON.stringify(value.resizeTrace) !== JSON.stringify(RESIZE_SEQUENCE)) {
    throw invalidResult('continuous resize trace did not round-trip exactly')
  }
  if (value.reconnectObserved !== reconnectRequired) {
    throw invalidResult(
      reconnectRequired
        ? 'reconnect was not observed'
        : 'unexpected reconnect observation',
    )
  }
  if (value.hostWakeSynthesized !== hostWakeRequired) {
    throw invalidResult(
      hostWakeRequired
        ? 'required host wake checkpoint was not observed'
        : 'unexpected host wake checkpoint in this smoke runner',
    )
  }
  if (value.staleOutputRejected !== reconnectRequired) {
    throw invalidResult(
      reconnectRequired
        ? 'retired session output was not rejected'
        : 'unexpected stale-output probe result',
    )
  }
  if (
    !Number.isSafeInteger(value.durationMs) ||
    value.durationMs < 1 ||
    value.durationMs > MAX_RESULT_DURATION_MS
  ) {
    throw invalidResult(
      `duration must be within 1..=${MAX_RESULT_DURATION_MS} ms`,
    )
  }
  if (
    !Number.isSafeInteger(value.firstConnectionMs) ||
    value.firstConnectionMs < 0 ||
    (value.ok &&
      (value.firstConnectionMs < 1 ||
        value.firstConnectionMs >= FIRST_CONNECTION_DEADLINE_MS))
  ) {
    throw invalidResult(
      `first connection must complete within 1..=${FIRST_CONNECTION_DEADLINE_MS - 1} ms`,
    )
  }

  return value
}

function collectOutput(stream) {
  let output = ''
  stream?.setEncoding('utf8')
  stream?.on('data', chunk => {
    output += chunk
  })
  return () => output
}

export function waitForClose(child) {
  return new Promise(resolve => {
    let spawnError = null
    child.once('error', error => {
      spawnError = error
    })
    // A killed process can leave a grandchild holding the stdio pipes, in
    // which case `close` never arrives and only `exit` does. This runner
    // escalates to SIGKILL on timeout, so waiting on `close` alone could hang
    // the acceptance run after it had already given up on the app.
    child.once('exit', (code, signal) => {
      resolve({ code, signal, spawnError })
    })
    child.once('close', (code, signal) => {
      resolve({ code, signal, spawnError })
    })
  })
}

import { buildArguments, buildEnvironment } from './build-contract.mjs'

export async function buildFreshTauriBinary({
  cwd,
  env,
  release = false,
  dependencies = defaultDependencies,
}) {
  /*
   * TASK 02 — the argv and the environment come from the build contract, not from here.
   *
   * This function used to spell them out, and after DDQ14 moved the probe commands behind
   * `smoke-probe` it kept building **without** that feature: the frontend called commands
   * the binary did not have, the app stalled after `main.tsx evaluated`, and every smoke
   * runner timed out 210 s later (run 46248678987, all three platforms).
   */
  const buildArgs = buildArguments({
    mode: 'smoke-evidence',
    profile: release ? 'release' : 'debug',
  })
  const buildEnv = buildEnvironment('smoke-evidence', env)
  const profileLabel = release ? 'release' : 'debug'
  let child
  try {
    child = dependencies.spawn(
      packageManagerCommand(dependencies.platform),
      buildArgs,
      {
        cwd,
        env: buildEnv,
        detached: true,
        // Windows exposes pnpm through a .cmd shim. Node cannot launch that
        // batch entry point with shell:false on all supported Windows hosts.
        // Keep direct spawning on Unix so process-group handling and the
        // existing macOS/Linux behavior remain unchanged.
        shell: dependencies.platform === 'win32',
        stdio: 'inherit',
      },
    )
  } catch (error) {
    throw new Error(`Failed to start Tauri ${profileLabel} build: ${error.message}`)
  }

  const status = await waitForTimedClose(
    child,
    dependencies,
    TAURI_BUILD_TIMEOUT_MS,
    signalProcessGroup,
  )
  if (status.timedOut) {
    throw new Error(
      `Tauri ${profileLabel} build timed out after ${TAURI_BUILD_TIMEOUT_MS} ms`,
    )
  }
  if (status.spawnError) {
    throw new Error(
      `Failed to run Tauri ${profileLabel} build: ${status.spawnError.message}`,
    )
  }
  if (status.code !== 0) {
    throw new Error(
      `Tauri ${profileLabel} build exited with code ${String(status.code)}${status.signal ? ` (${status.signal})` : ''}`,
    )
  }
}

export async function cargoTargetDirectory({
  cwd,
  env,
  dependencies = defaultDependencies,
}) {
  const manifestPath = path.join(cwd, 'src-tauri/Cargo.toml')
  let child
  try {
    child = dependencies.spawn(
      'cargo',
      [
        'metadata',
        '--format-version',
        '1',
        '--no-deps',
        '--locked',
        '--manifest-path',
        manifestPath,
      ],
      {
        cwd,
        env,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
  } catch (error) {
    throw new Error(`Failed to start cargo metadata: ${error.message}`)
  }

  const stdout = collectOutput(child.stdout)
  const stderr = collectOutput(child.stderr)
  const status = await waitForTimedClose(
    child,
    dependencies,
    CARGO_METADATA_TIMEOUT_MS,
  )
  if (status.timedOut) {
    throw new Error(
      `cargo metadata timed out after ${CARGO_METADATA_TIMEOUT_MS} ms`,
    )
  }
  if (status.spawnError) {
    throw new Error(
      `Failed to run cargo metadata: ${status.spawnError.message}`,
    )
  }
  if (status.code !== 0) {
    const detail = stderr().trim()
    throw new Error(
      `cargo metadata exited with code ${String(status.code)}${detail ? `: ${detail}` : ''}`,
    )
  }

  let metadata
  try {
    metadata = JSON.parse(stdout())
  } catch {
    throw new Error('cargo metadata returned invalid JSON')
  }
  if (
    typeof metadata?.target_directory !== 'string' ||
    !path.isAbsolute(metadata.target_directory)
  ) {
    throw new Error(
      'cargo metadata did not return an absolute target_directory',
    )
  }
  return metadata.target_directory
}

function signalChild(child, signal) {
  try {
    child.kill(signal)
  } catch {
    // The process may have closed between the timeout callback and kill.
  }
}

function signalProcessGroup(child, signal, dependencies) {
  if (Number.isSafeInteger(child.pid) && child.pid > 0) {
    try {
      dependencies.killProcess(-child.pid, signal)
      return
    } catch {
      // Fall back when the process exited before its group could be signalled.
    }
  }
  signalChild(child, signal)
}

async function waitForTimedClose(
  child,
  dependencies,
  timeoutMs,
  signal = signalChild,
  abortSignal,
  closePromise,
) {
  let timedOut = false
  let aborted = false
  let forceKillTimer
  const statusPromise = closePromise ?? waitForClose(child)
  const terminate = (reason, markAborted = false) => {
    if (markAborted) aborted = true
    signal(child, reason, dependencies)
    forceKillTimer = dependencies.setTimeout(
      () => signal(child, 'SIGKILL', dependencies),
      FORCE_KILL_GRACE_MS,
    )
  }
  const timeoutTimer = dependencies.setTimeout(() => {
    timedOut = true
    terminate('SIGTERM')
  }, timeoutMs)
  const onAbort = () => terminate('SIGTERM', true)
  if (abortSignal) {
    if (abortSignal.aborted) onAbort()
    else abortSignal.addEventListener('abort', onAbort, { once: true })
  }

  const status = await statusPromise
  dependencies.clearTimeout(timeoutTimer)
  if (forceKillTimer !== undefined) dependencies.clearTimeout(forceKillTimer)
  abortSignal?.removeEventListener('abort', onAbort)

  return { ...status, timedOut, aborted }
}

async function waitForApplication(
  child,
  dependencies,
  abortSignal,
  closePromise,
) {
  const status = await waitForTimedClose(
    child,
    dependencies,
    APP_TIMEOUT_MS,
    signalChild,
    abortSignal,
    closePromise,
  )

  if (status.aborted) throw abortReason(abortSignal)
  if (status.timedOut) {
    throw new Error(`Terminal smoke timed out after ${APP_TIMEOUT_MS} ms`)
  }
  if (status.spawnError) {
    throw new Error(
      `Failed to start terminal smoke binary: ${status.spawnError.message}`,
    )
  }
  return status
}

function applicationExitMessage(status) {
  return `Terminal smoke exited with code ${String(status.code)}${status.signal ? ` (${status.signal})` : ''}`
}

function abortReason(signal) {
  return signal.reason instanceof Error
    ? signal.reason
    : new Error('Terminal smoke reconnect control cancelled')
}

function startAbortable(start, signal, onLateCleanup) {
  const operation = Promise.resolve().then(() => {
    if (signal?.aborted) throw abortReason(signal)
    return start()
  })
  if (!signal) return operation

  return new Promise((resolve, reject) => {
    let settled = false
    let lateCleanupRegistered = false
    const cleanup = () => signal.removeEventListener('abort', onAbort)
    const stopLateFixture = value => {
      if (!value || typeof value.stop !== 'function') return Promise.resolve()
      return Promise.resolve(value.stop()).catch(() => {})
    }
    const onAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      reject(abortReason(signal))
      lateCleanupRegistered = typeof onLateCleanup === 'function'
      onLateCleanup?.(
        operation.then(
          value => stopLateFixture(value),
          () => {},
        ),
      )
    }
    signal.addEventListener('abort', onAbort, { once: true })
    operation.then(
      value => {
        if (settled) {
          if (!lateCleanupRegistered) stopLateFixture(value)
          return
        }
        settled = true
        cleanup()
        resolve(value)
      },
      error => {
        if (settled) return
        settled = true
        cleanup()
        reject(error)
      },
    )
  })
}

async function waitForReconnectCheckpoint(filePath, dependencies, signal) {
  const deadline = dependencies.now() + RECONNECT_CHECKPOINT_TIMEOUT_MS
  while (dependencies.now() <= deadline) {
    if (signal.aborted) throw abortReason(signal)
    try {
      await dependencies.access(filePath)
      return
    } catch {
      await new Promise((resolve, reject) => {
        let timer
        const finish = error => {
          signal.removeEventListener('abort', onAbort)
          if (error) reject(error)
          else resolve()
        }
        const onAbort = () => {
          dependencies.clearTimeout(timer)
          finish(abortReason(signal))
        }
        timer = dependencies.setTimeout(() => finish(), 100)
        signal.addEventListener('abort', onAbort, { once: true })
      })
    }
  }
  throw new Error(
    `Terminal smoke reconnect checkpoint did not arrive within ${RECONNECT_CHECKPOINT_TIMEOUT_MS} ms`,
  )
}

async function waitForReconnectAndApplication(
  child,
  reconnectControlPath,
  sshd,
  dependencies,
  outageHoldMs,
  hostWakeControlPath,
  abortSignal,
  firstConnectOutage,
  closePromise,
) {
  const controller = new AbortController()
  const onAbort = () => controller.abort(abortReason(abortSignal))
  abortSignal?.addEventListener('abort', onAbort, { once: true })
  const application = waitForApplication(
    child,
    dependencies,
    abortSignal,
    closePromise,
  ).then(
    status => ({ error: null, status }),
    error => ({ error, status: null }),
  )
  const reconnect = waitForReconnectCheckpoint(
    reconnectControlPath,
    dependencies,
    controller.signal,
  )
    .then(() =>
      // In the first-connect case the host is already down and coming back on
      // its own schedule, so bouncing it here would end the outage before the
      // reconnect ladder had anything to walk.
      firstConnectOutage !== undefined
        ? firstConnectOutage
        : hostWakeControlPath !== undefined
          ? sshd.interruptUntilControl({
              controlPath: hostWakeControlPath,
              signal: controller.signal,
            })
        : outageHoldMs === undefined
          ? sshd.restart()
          : sshd.interrupt({ holdMs: outageHoldMs }),
    )
    .then(
      () => ({ error: null }),
      error => ({ error }),
    )
  try {
    const first = await Promise.race([
      application.then(outcome => ({ kind: 'application', outcome })),
      reconnect.then(outcome => ({ kind: 'reconnect', outcome })),
    ])

    if (first.kind === 'reconnect' && first.outcome.error) {
      signalChild(child, 'SIGTERM')
      const forceKillTimer = dependencies.setTimeout(
        () => signalChild(child, 'SIGKILL'),
        FORCE_KILL_GRACE_MS,
      )
      await application
      dependencies.clearTimeout(forceKillTimer)
      throw first.outcome.error
    }

    const applicationOutcome =
      first.kind === 'application' ? first.outcome : await application
    controller.abort(new Error('Terminal smoke application closed'))
    const reconnectOutcome = await reconnect
    if (applicationOutcome.error) throw applicationOutcome.error
    if (reconnectOutcome.error && applicationOutcome.status.code !== 0) {
      // The application exited on its own before publishing the checkpoint.
      // Throwing the abort error the local controller just raised would mask
      // that with "Terminal smoke application closed", which names no cause.
      throw new Error(
        `${applicationExitMessage(applicationOutcome.status)} without waiting for the reconnect checkpoint`,
      )
    }
    return applicationOutcome.status
  } finally {
    abortSignal?.removeEventListener('abort', onAbort)
    controller.abort(new Error('Terminal smoke application closed'))
  }
}

function collectOutputPipe(command, args, options, dependencies, label) {
  return new Promise((resolve, reject) => {
    let child
    try {
      child = dependencies.spawn(command, args, options)
    } catch (error) {
      reject(new Error(`${label} could not start: ${error.message}`))
      return
    }
    let output = ''
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', chunk => (output += chunk))
    child.stderr?.on('data', chunk => (output += chunk))
    const timer = dependencies.setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        // The command closed between the timer and signal.
      }
      reject(new Error(`${label} timed out`))
    }, AGENT_ADD_TIMEOUT_MS)
    child.once('error', error => {
      dependencies.clearTimeout(timer)
      reject(new Error(`${label} could not start: ${error.message}`))
    })
    child.once('close', code => {
      dependencies.clearTimeout(timer)
      if (code !== 0) {
        reject(new Error(`${label} exited with code ${String(code)}: ${output.trim()}`))
        return
      }
      resolve(output)
    })
  })
}

/**
 * Resolves the binary a runner is about to launch and returns its digest.
 * Evidence files must record this value: every later build relinks the same
 * path, so a measurement is only reproducible together with its hash.
 */
export async function resolveBuiltBinary({
  targetDirectory,
  release = false,
  cwd = PROJECT_ROOT,
  env = process.env,
  dependencies = defaultDependencies,
}) {
  const resolved =
    targetDirectory ?? (await cargoTargetDirectory({ cwd, env, dependencies }))
  const executable = terminalExecutablePath(resolved, {
    release,
    platform: dependencies.platform,
  })
  await dependencies.access(executable)
  const contents = await dependencies.readFile(executable)
  return {
    executable,
    sha256: createHash('sha256').update(contents).digest('hex'),
  }
}

/**
 * The smoke and probe entry points are only compiled into the frontend when
 * VITE_TERMINAL_SMOKE_BUILD=1, so a plain `tauri build` yields a binary that
 * cannot run a single smoke case. That makes an instrumented binary a genuinely
 * different artifact from a shipping one.
 *
 * This matters for evidence. A cold-start number measured on a shipping binary
 * and an SSH matrix measured on an instrumented one are not measurements of the
 * same build, and a gate that treats a shared sha256 as proof of a shared build
 * would be trusting a coincidence. Instrumented builds reference lazily loaded
 * smoke/probe chunks by filename; shipping builds do not, which makes the
 * embedded asset list a reliable discriminator.
 */
export function findInstrumentedChunkNames(contents) {
  const text = contents.toString('latin1')
  const names = text.match(/[A-Za-z0-9_.-]{4,}\.(?:js|css)/g) ?? []
  return [...new Set(names)].filter(name =>
    /smoke|probe|automation|experiment/i.test(name),
  )
}

/**
 * Smoke-only Rust command names, as they appear in a `generate_handler!` table.
 *
 * ## Why the frontend chunk check was not enough
 *
 * `findInstrumentedChunkNames` matches `*.js` / `*.css` names inside the binary. That
 * proved the *frontend* was built with `VITE_TERMINAL_SMOKE_BUILD=1` and said nothing
 * about the Rust side — which is the half DDQ14 moved behind the `smoke-probe` feature.
 *
 * Measured on run 46248678987: every platform's evidence build passed this check, called
 * commands the binary did not have, and stalled after `main.tsx evaluated`. The gate that
 * was supposed to catch a mis-built artifact was green on a mis-built artifact.
 *
 * These are the registered handler names, which `generate_handler!` emits as adjacent
 * string literals. Measured against two real builds: **1 occurrence** with
 * `--features smoke-probe`, **0** without.
 */
const SMOKE_COMMAND_MARKERS = [
  'terminal_smoke_config',
  'terminal_smoke_reconnect_policy',
  'input_probe_config',
  'raw_input_probe_config',
  'shell_probe_config',
]

/** Which smoke-only Rust commands this binary actually registers. */
export function findSmokeCommands(contents) {
  const text = contents.toString('latin1')
  return SMOKE_COMMAND_MARKERS.filter(marker => text.includes(marker))
}

export async function assertSmokeInstrumentedBinary(
  binary,
  dependencies = defaultDependencies,
) {
  const contents = await dependencies.readFile(binary.executable)
  const instrumented = findInstrumentedChunkNames(contents)
  if (instrumented.length === 0) {
    throw new Error(
      `${binary.executable} was built without VITE_TERMINAL_SMOKE_BUILD=1, so it ` +
        'cannot run smoke cases. Build with the flag, or drop --reuse-binary to let ' +
        'the matrix build an instrumented binary. Note that an instrumented binary ' +
        'is a different artifact from a shipping one: cold-start numbers measured on ' +
        'a shipping binary must not be presented as covering this matrix.',
    )
  }
  /*
   * Both halves, or the frontend calls commands this binary does not have and the app
   * stalls after `main.tsx evaluated` — measured on every platform in run 46248678987,
   * with this check green because it only looked at the frontend half.
   */
  const commands = findSmokeCommands(contents)
  if (commands.length === 0) {
    throw new Error(
      `${binary.executable} carries the smoke frontend but no smoke Rust commands: it ` +
        'was built without `--features smoke-probe`. The frontend will invoke commands ' +
        'the binary does not register and the app will stall after "main.tsx evaluated". ' +
        'Build it with `node scripts/build-tauri.mjs --mode smoke-evidence` — the flags ' +
        'belong together and neither half works alone.',
    )
  }
  return { chunks: instrumented, commands }
}


async function startSmokeAgent({ runDirectory, privateKey, dependencies }) {
  const socketPath = path.join(runDirectory, 'agent.sock')
  let agent
  try {
    agent = dependencies.spawn(SSH_AGENT_PATH, ['-a', socketPath, '-D'], {
      cwd: runDirectory,
      shell: false,
      stdio: ['ignore', 'ignore', 'ignore'],
    })
  } catch (error) {
    throw new Error(`SSH agent could not start: ${error.message}`)
  }
  const agentClose = new Promise(resolve => {
    agent.once('error', () => resolve())
    agent.once('close', () => resolve())
  })
  const agentEnv = { SSH_AUTH_SOCK: socketPath }
  try {
    for (let attempt = 1; attempt <= 20; attempt += 1) {
      try {
        await dependencies.access(socketPath)
        break
      } catch {
        if (attempt === 20) {
          throw new Error('SSH agent socket did not appear')
        }
        await new Promise(resolve => dependencies.setTimeout(resolve, 100))
      }
    }
    const privateKeyPath = path.join(runDirectory, 'agent-identity')
    await dependencies.writeFile(privateKeyPath, privateKey, {
      encoding: 'utf8',
      mode: 0o600,
    })
    await collectOutputPipe(
      SSH_ADD_PATH,
      [privateKeyPath],
      { cwd: runDirectory, env: { ...process.env, ...agentEnv }, shell: false, stdio: ['ignore', 'pipe', 'pipe'] },
      dependencies,
      'ssh-add',
    )
  } catch (error) {
    try {
      agent.kill('SIGTERM')
    } catch {
      // The agent may already be gone.
    }
    await agentClose
    throw error
  }
  return {
    env: agentEnv,
    stop: async () => {
      try {
        agent.kill('SIGTERM')
      } catch {
        // The agent may already be gone.
      }
      await agentClose
    },
  }
}

async function startSmokeFixtures({
  runDirectory,
  auth,
  dependencies,
  signal,
  onLateCleanup,
  failureRequired = false,
  failureScenario,
}) {
  /*
   * F09 — a scenario names which side of the connection is broken.
   *
   * `--failure` alone keeps SSH19's meaning (a direct connection to a dead port). A
   * scenario selects a specific break, including jump-host ones, which `--auth jump` could
   * not express: `--auth` says how to authenticate, not what should go wrong.
   */
  if (failureScenario !== undefined) {
    return startFailureScenarioFixture({
      runDirectory,
      scenario: failureScenario,
      dependencies,
      signal,
      onLateCleanup,
    })
  }
  if (failureRequired) {
    return startUnreachableFixture({ runDirectory, dependencies, signal, onLateCleanup })
  }
  if (auth === 'password') {
    return {
      fixture: await startAbortable(
        () => dependencies.startPasswordSshd({ runDirectory }),
        signal,
        onLateCleanup,
      ),
      agent: null,
    }
  }
  if (auth === 'cert') {
    return {
      fixture: await startAbortable(
        () => dependencies.startSshd({ runDirectory, mode: 'cert' }),
        signal,
        onLateCleanup,
      ),
      agent: null,
    }
  }
  if (auth === 'agent') {
    const fixture = await startAbortable(
      () =>
        dependencies.startSshd({
          runDirectory,
          connectionExtra: { authMode: 'agent', privateKey: null },
        }),
      signal,
      onLateCleanup,
    )
    try {
      const agent = await startAbortable(
        () =>
          startSmokeAgent({
            runDirectory,
            privateKey: fixture.identityKey,
            dependencies,
          }),
        signal,
        onLateCleanup,
      )
      return { fixture, agent }
    } catch (error) {
      try {
        await fixture.stop()
      } catch {
        // Preserve the agent setup failure; fixture cleanup is best effort.
      }
      throw error
    }
  }
  if (auth === 'jump') {
    const target = await startAbortable(
      () => dependencies.startSshd({ runDirectory }),
      signal,
      onLateCleanup,
    )
    let jump
    try {
      jump = await startAbortable(
        () =>
          dependencies.startSshd({
            runDirectory: path.join(runDirectory, 'jump'),
            role: 'jump',
            targetPort: target.port,
          }),
        signal,
        onLateCleanup,
      )
      const composed = {
        host: target.host,
        port: target.port,
        username: target.username,
        authMode: 'key',
        expectedHostKey: target.expectedHostKey,
        privateKey: target.privateKey,
        password: null,
        certificate: null,
        jump: {
          host: jump.host,
          port: jump.port,
          username: jump.username,
          privateKey: jump.privateKey,
          expectedHostKey: jump.expectedHostKey,
        },
      }
      await dependencies.writeFile(target.configPath, `${JSON.stringify(composed)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      })
      let restartPromise
      return {
        fixture: {
          ...composed,
          configPath: target.configPath,
          restart: () => {
            if (restartPromise) return restartPromise
            restartPromise = (async () => {
              // Rebuild the bastion transport before the target so the next
              // direct-tcpip session cannot reuse the old forwarding path.
              await jump.restart()
              await target.restart()
            })()
            return restartPromise
          },
          stop: async () => {
            await target.stop()
            await jump.stop()
          },
        },
        agent: null,
      }
    } catch (error) {
      try {
        await jump?.stop()
      } catch {
        // Preserve the setup failure; fixture cleanup is best effort.
      }
      try {
        await target.stop()
      } catch {
        // Preserve the setup failure; fixture cleanup is best effort.
      }
      throw error
    }
  }
  return {
    fixture: await startAbortable(
      () => dependencies.startSshd({ runDirectory }),
      signal,
      onLateCleanup,
    ),
    agent: null,
  }
}

/**
 * SSH19 — a host that is reachable in configuration but never answers.
 *
 * ## Why this shape and not a "dead port" constant
 *
 * The fixture already writes a `connection.json` carrying the key, the pinned host key
 * and the user name — everything the product needs to *attempt* a connection. Starting
 * the daemon and then stopping it leaves that configuration intact while the port goes
 * silent, which is exactly what a VPN that never came up or a machine that is off looks
 * like from the client.
 *
 * A hard-coded unused port would work today and break the first time something else bound
 * it; this reuses the fixture's own port selection and only changes when the daemon
 * listens.
 */
/**
 * F09 — build the fixture a named failure scenario describes.
 *
 * Each branch sets up exactly one broken thing and leaves everything else real: real
 * `sshd` daemons, real keys, real host keys. Nothing here fabricates a Rust error object;
 * the product is expected to discover each break on its own.
 *
 * The two-hop branches need two daemons. Where a scenario needs one side to refuse a key
 * it does not have, the fixture's real `authorized_keys` is replaced *after* the daemon is
 * up with a key that is not the client's — the daemon keeps the exact configuration it was
 * validated with, and the refusal is the server's own.
 */
async function startFailureScenarioFixture({
  runDirectory,
  scenario,
  dependencies,
  signal,
  onLateCleanup,
}) {
  assertKnownScenario(scenario)
  const expectations = FAILURE_EXPECTATIONS[scenario]

  if (scenario === 'DIRECT_UNREACHABLE') {
    // The same fixture SSH19 uses: a real config whose listener was stopped, so the
    // product dials a port nothing answers on.
    return startUnreachableFixture({ runDirectory, dependencies, signal, onLateCleanup })
  }

  const target = await startAbortable(
    () =>
      dependencies.startSshd({
        runDirectory: path.join(runDirectory, 'target'),
        role: 'target',
      }),
    signal,
    onLateCleanup,
  )
  /*
   * `TUNNEL_OPEN_FAILED` needs the bastion to refuse the forward. The fixture expresses
   * that by pointing `PermitOpen` at a port nothing listens on, so sshd answers the
   * `direct-tcpip` request itself — a real refusal, not a simulated one.
   */
  const forbidden =
    scenario === 'TUNNEL_OPEN_FAILED' ? await reserveForbiddenPort(dependencies) : null
  const jumpTargetPort = forbidden ? forbidden.port : target.port
  let jump
  try {
    jump = await startAbortable(
      () =>
        dependencies.startSshd({
          runDirectory: path.join(runDirectory, 'jump'),
          role: 'jump',
          targetPort: jumpTargetPort,
        }),
      signal,
      onLateCleanup,
    )

    if (scenario === 'BASTION_UNREACHABLE') {
      /*
       * The config keeps pointing at the bastion; only its listener goes away. Same shape
       * SSH19 uses for the direct case, so the product dials a port nothing answers on.
       */
      await jump.stop()
    }

    const servedHostKey = hostKeyLine(await dependencies.readFile(jump.knownHostsPath, 'utf8'))

    const composed = {
      host: target.host,
      port: target.port,
      username: target.username,
      authMode: 'key',
      // A pinned key the server does not present: the refusal is the product's own
      // comparison, which is the point of the scenario.
      expectedHostKey:
        scenario === 'TARGET_HOST_KEY_REJECTED'
          ? await generatedPublicKey(runDirectory, 'target-pin', dependencies)
          : target.expectedHostKey,
      /*
       * ## How a credential refusal is produced, and how it is not
       *
       * The first implementation replaced the daemon's `authorized_keys` with a foreign
       * key after the fixture was up. Measured: every connection to that daemon then died
       * with `Connection reset by peer` during the handshake — six retries, then the
       * smoke gave up. Isolated by disabling only the replacement, with the same jump
       * topology and the same failure flag: the run connected end to end. So the topology
       * was always fine and the file mutation was the whole problem.
       *
       * The repository already had a proven way to produce both refusals, in
       * `src-tauri/src/session/ssh/ssh_jump_e2e_tests.rs`: hand the client a **real** key
       * that the server it is talking to does not know. Nothing on disk changes, the
       * refusal is the server's own, and the case is already known to attribute correctly.
       * These scenarios copy that instead of inventing a second mechanism.
       */
      privateKey:
        scenario === 'TARGET_AUTH_REJECTED'
          ? // The target does not know the bastion's key. The bastion still recognises
            // the jump credential, so the tunnel opens and the refusal comes from behind
            // it — which is what makes this a *target* refusal.
            jump.privateKey
          : target.privateKey,
      password: null,
      certificate: null,
      jump: {
        host: jump.host,
        port: jump.port,
        username: jump.username,
        privateKey:
          scenario === 'BASTION_AUTH_REJECTED'
            ? // The bastion recognises only its own key; the target's is a real key it
              // has never seen.
              target.privateKey
            : jump.privateKey,
        expectedHostKey:
          scenario === 'BASTION_HOST_KEY_REJECTED'
            ? await generatedPublicKey(runDirectory, 'bastion-pin', dependencies)
            : servedHostKey,
      },
    }
    await dependencies.writeFile(target.configPath, `${JSON.stringify(composed)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    })

    return {
      fixture: {
        ...composed,
        configPath: target.configPath,
        scenario,
        expectations,
        targetLog: () =>
          typeof target.daemonLog === 'function' ? target.daemonLog() : '',
        jumpLog: () => (typeof jump.daemonLog === 'function' ? jump.daemonLog() : ''),
        stop: async () => {
          try {
            await target.stop()
            await jump.stop()
          } finally {
            await forbidden?.release()
          }
        },
      },
      agent: null,
    }
  } catch (error) {
    try {
      await jump?.stop()
    } catch {
      // Preserve the setup failure.
    }
    try {
      await target.stop()
    } catch {
      // Preserve the setup failure.
    }
    throw error
  }
}

/**
 * Replace a daemon's `authorized_keys` with a key the client does not hold.
 *
 * The daemon is not restarted: OpenSSH re-reads `authorized_keys` for each connection, and
 * `StrictModes` only checks the directory the file lives in, which the fixture already
 * made private. The replacement key is generated here so the refusal is a real key
 * mismatch rather than a missing file.
 */
/**
 * The tail of each daemon's log, as a suffix for an error message.
 *
 * Bounded on purpose: sshd's VERBOSE log is long, and the lines that matter are the last
 * few — the connection attempts the product just made.
 */
/**
 * F13 — the environment that makes the shipped manager walk a chosen policy.
 *
 * Absent fields are omitted rather than defaulted, so a scenario that sets only
 * `maxAttempts` leaves the product's own backoff in place. A value that is not a positive
 * integer throws here, at harness start, instead of reaching the app and being normalised
 * into the defaults — which would make the run pass while proving nothing.
 */
function reconnectPolicyEnvironment(policy) {
  if (policy === undefined || policy === null) return {}
  const environment = {}
  for (const [field, variable] of [
    ['baseDelayMs', 'TERMINAL_SMOKE_RECONNECT_BASE_DELAY_MS'],
    ['maxAttempts', 'TERMINAL_SMOKE_RECONNECT_MAX_ATTEMPTS'],
  ]) {
    const value = policy[field]
    if (value === undefined) continue
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(
        `reconnectPolicy.${field} must be a positive integer, got ${JSON.stringify(value)}`,
      )
    }
    environment[variable] = String(value)
  }
  return environment
}

/**
 * F13 — check the dials the server logged against the policy the run asked for.
 *
 * ## Which daemon
 *
 * The scenario decides. A policy run is meant to use a scenario whose first hop a client
 * must dial every time — for a jump scenario that is the **bastion**, because the target is
 * only reachable through the forwarded channel. Counting on the wrong daemon would read
 * zero and fail a correct product, so an unknown scenario is an error rather than a guess.
 *
 * ## Why `maxAttempts` is required
 *
 * The dial relationship is `1 + maxAttempts`; a policy that sets only `baseDelayMs` says
 * nothing about how many dials to expect. That run is legitimate (it exercises the backoff)
 * but it cannot be checked by counting, and pretending otherwise would invent a number.
 */

/**
 * RC15 — refused credentials are checked on every run of a refusal scenario.
 *
 * Deliberately not behind a flag: this is a property the product must always have, and a
 * check that only runs when someone remembers to pass a flag is the mechanism-with-no-
 * consumer shape this repository keeps finding. The cost is reading a log the harness has
 * already collected.
 *
 * ## Which daemon
 *
 * The one that refuses. `BASTION_AUTH_REJECTED` refuses at the bastion, `TARGET_AUTH_REJECTED`
 * at the target; counting the other one would read zero and pass for the wrong reason.
 */
function credentialRefusalDialChecks({ scenario, fixture }) {
  const logOf = {
    BASTION_AUTH_REJECTED: fixture?.jumpLog,
    TARGET_AUTH_REJECTED: fixture?.targetLog,
  }[scenario]
  if (typeof logOf !== 'function') return []
  /*
   * An empty log means this run has no daemon output to judge — a test double, or a daemon
   * that failed to start and whose failure the run already reports. Treating it as "zero
   * refusals, therefore wrong" would fail on the absence of evidence rather than on
   * evidence of a defect; measured: two harness tests whose fake daemons log nothing went
   * red with "server refused it 0 time(s)". A log with content is the only case where a
   * missing refusal means something.
   */
  const log = logOf()
  if (typeof log !== 'string' || log.trim() === '') return []
  return credentialRefusalProblems({ observed: countServerRefusals(log) })
}

function reconnectPolicyDialChecks({ policy, scenario, fixture }) {
  if (!Number.isSafeInteger(policy.maxAttempts) || policy.maxAttempts <= 0) {
    throw new Error(
      'a reconnectPolicy used for server-side verification must set a positive maxAttempts',
    )
  }
  const logOf = { TUNNEL_OPEN_FAILED: fixture?.jumpLog }[scenario]
  if (typeof logOf !== 'function') {
    throw new Error(
      `reconnectPolicy needs a scenario whose first hop is always dialled; ` +
        `${scenario ?? 'no scenario'} has no daemon to count on`,
    )
  }
  return connectionCountProblems({
    observed: countServerConnections(logOf()),
    maxAttempts: policy.maxAttempts,
  })
}

function daemonLogDetail(fixture) {
  const parts = []
  for (const [label, log] of [
    ['target', fixture?.targetLog],
    ['jump', fixture?.jumpLog],
  ]) {
    if (typeof log !== 'function') continue
    const text = String(log() ?? '').trim()
    if (text === '') continue
    parts.push(`\n[${label} sshd, last 25 lines]\n${text.split('\n').slice(-25).join('\n')}`)
  }
  return parts.length === 0 ? '' : parts.join('')
}

/** The `[host]:port KEY` text `known_hosts` holds, reduced to the key. */
function hostKeyLine(knownHosts) {
  const line = knownHosts.trim().split('\n')[0] ?? ''
  const parts = line.trim().split(/\s+/)
  return parts.slice(1).join(' ')
}

/**
 * A real public key that matches nothing the fixture serves.
 *
 * Generated by `ssh-keygen` rather than written as a constant. Two reasons, both learned
 * from this repository's own mistakes: the Rust smoke config validator calls
 * `PublicKey::from_openssh` and rejects anything malformed, and a hand-assembled base64
 * string is the kind of thing that looks plausible and fails on the first real run. A
 * generated key parses by construction and cannot collide with the fixture's fresh
 * per-run host key.
 */
async function generatedPublicKey(runDirectory, label, dependencies) {
  const keyPath = path.join(runDirectory, `${label}-pin`)
  await dependencies.execFile(SSH_KEYGEN, ['-q', '-t', 'ed25519', '-N', '', '-f', keyPath])
  return (await dependencies.readFile(`${keyPath}.pub`, 'utf8')).trim()
}

/**
 * A loopback port the bastion is not permitted to forward to.
 *
 * The port is chosen by binding and *staying bound* for the lifetime of the run. Closing
 * the probe socket and reusing its number would let the OS hand that port to the target
 * daemon — the earlier version did exactly that and could have produced a scenario where
 * the forbidden forward silently became an allowed one.
 *
 * The returned release function must be called from the fixture's `stop`.
 */
async function reserveForbiddenPort(dependencies) {
  const server = dependencies.createServer?.()
  if (!server) throw new Error('the smoke harness needs net.createServer to pick a forbidden port')
  const port = await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve(server.address().port))
  })
  return {
    port,
    release: () => new Promise(resolve => server.close(() => resolve())),
  }
}

async function startUnreachableFixture({ runDirectory, dependencies, signal, onLateCleanup }) {
  const fixture = await startAbortable(
    () => dependencies.startSshd({ runDirectory }),
    signal,
    onLateCleanup,
  )
  // The configuration file survives; only the listener goes away.
  await fixture.stop()
  return { fixture, agent: null }
}

async function runTerminalSmokeAttempt({
  cwd = PROJECT_ROOT,
  env = process.env,
  reconnect = false,
  outageHoldMs,
  firstConnectOutageHoldMs,
  hostWakeRequired = false,
  /**
   * SSH19 — connect to a host that never answers, and require the ladder to end in a
   * user-visible failure carrying a structured reason.
   *
   * The other scenarios all assert "eventually connected", which leaves the path a user
   * hits on a dead port untested at the backend.
   */
  failureRequired = false,
  /** F09 — which concrete break to set up; implies `failureRequired`. */
  failureScenario,
  /**
   * F13 — the reconnect policy the ladder must walk, as `{ baseDelayMs?, maxAttempts? }`.
   *
   * Reaches the *shipped* singleton through the two environment variables Rust reads, so
   * the numbers under test are the ones the product would use, not a manager this harness
   * built for the occasion.
   */
  reconnectPolicy,
  auth = 'key',
  skipBuild = false,
  release = false,
  targetDirectory,
  signal = new AbortController().signal,
  dependencies: overrides = {},
} = {}) {
  const dependencies = { ...defaultDependencies, ...overrides }
  if (dependencies.platform !== 'darwin' && dependencies.platform !== 'linux') {
    throw new Error('Terminal smoke is only supported on macOS and Linux')
  }
  if (!SUPPORTED_AUTH_MODES.includes(auth)) {
    throw new Error(`terminal smoke auth mode must be one of ${SUPPORTED_AUTH_MODES.join('/')}`)
  }
  if (signal.aborted) throw abortReason(signal)

  if (!skipBuild) {
    await buildFreshTauriBinary({ cwd, env, release, dependencies })
  }
  const resolvedTargetDirectory =
    targetDirectory ?? (await cargoTargetDirectory({ cwd, env, dependencies }))
  const runDirectory = await dependencies.mkdtemp(
    path.join(dependencies.tempDirectory, 'terminal-smoke-'),
  )
  let fixture
  let agent = null
  const lateFixtureCleanups = []
  let rendererHeartbeat = null

  try {
    ;({ fixture, agent } = await startSmokeFixtures({
      runDirectory,
      auth,
      dependencies,
      signal,
      failureRequired: failureRequired || failureScenario !== undefined,
      ...(failureScenario === undefined ? {} : { failureScenario }),
      onLateCleanup: cleanup => lateFixtureCleanups.push(cleanup),
    }))
    // The first-connect outage has to be armed before the application spawns,
    // and the old daemon must have exited before the first SSH attempt starts.
    // Waiting only for the final promise would wait until the host is back and
    // skip the outage; waiting for its optional `ready` checkpoint preserves
    // the down window while eliminating the old-daemon race.
    const firstConnectOutage =
      firstConnectOutageHoldMs === undefined
        ? undefined
        : fixture.outageBeforeFirstConnect({ holdMs: firstConnectOutageHoldMs })
    if (firstConnectOutage?.ready) await firstConnectOutage.ready
    if (signal.aborted) throw abortReason(signal)
    const resultPath = path.join(runDirectory, 'result.json')
    const reconnectControlPath = path.join(runDirectory, 'reconnect.ready')
    const hostWakeControlPath = path.join(runDirectory, 'host-wake.ready')
    const hostWakeEventPath = path.join(runDirectory, 'host-wake.events.ndjson')
    if (hostWakeRequired) {
      await dependencies.writeFile(hostWakeControlPath, '')
      await dependencies.writeFile(hostWakeEventPath, '')
      rendererHeartbeat = await dependencies.startRendererHeartbeat({
        directory: runDirectory,
      })
    }
    const smokeEnvironment = { ...env }
    for (const key of PROFILE_ENVIRONMENT_KEYS) {
      delete smokeEnvironment[key]
    }
    Object.assign(smokeEnvironment, {
      HOME: runDirectory,
      HISTFILE: '/dev/null',
      PS1: '',
      PS2: '',
      TERMINAL_SMOKE: '1',
      TERMINAL_SMOKE_RESULT_PATH: resultPath,
      TERMINAL_SMOKE_SSH_CONFIG_PATH: fixture.configPath,
      ...(reconnect
        ? { TERMINAL_SMOKE_RECONNECT_CONTROL_PATH: reconnectControlPath }
        : {}),
      ...(hostWakeRequired
        ? { TERMINAL_SMOKE_HOST_WAKE_PATH: hostWakeControlPath }
        : {}),
      /*
       * F09 — the scenario implies the failure mode, and this is where it has to be said.
       *
       * The option was already widened to `failureRequired || failureScenario !== undefined`
       * in two places, but the environment variable that tells *Rust* was still keyed on
       * `failureRequired` alone. Measured consequence: every `--scenario` run started the
       * app in the ordinary success mode, so the frontend's failure reporter was disabled
       * and Rust adjudicated an ordinary run — `stage=connecting`, six retries, and an
       * error that looked like a product bug in the jump path rather than a harness bug.
       * One flag, two consumers, and only one of them was updated.
       */
      ...(failureRequired || failureScenario !== undefined
        ? { TERMINAL_SMOKE_FAILURE: '1' }
        : {}),
      /*
       * F13 — the reconnect policy this run must walk.
       *
       * Passed through as the two environment variables the Rust smoke command reads, so
       * the policy reaches the *shipped* singleton the smoke UI drives. That is the whole
       * point of the flag: before it, a custom `baseDelayMs`/`maxAttempts` existed only in
       * unit tests that constructed their own manager.
       */
      ...reconnectPolicyEnvironment(reconnectPolicy),
      ...(rendererHeartbeat
        ? {
            TERMINAL_SMOKE_RENDERER_HEARTBEAT_ENDPOINT:
              rendererHeartbeat.endpoint,
            TERMINAL_SMOKE_RENDERER_HEARTBEAT_TOKEN: rendererHeartbeat.token,
          }
        : {}),
      ...(agent ? agent.env : {}),
    })

    const executable = path.join(
      resolvedTargetDirectory,
      release ? 'release' : 'debug',
      'terminal',
    )
    let child
    try {
      child = dependencies.spawn(executable, [], {
        cwd,
        env: smokeEnvironment,
        shell: false,
        stdio: 'inherit',
      })
    } catch (error) {
      throw new Error(`Failed to start terminal smoke binary: ${error.message}`)
    }

    const closePromise = waitForClose(child)
    const application = reconnect
      ? waitForReconnectAndApplication(
          child,
          reconnectControlPath,
          fixture,
          dependencies,
          outageHoldMs,
          hostWakeRequired ? hostWakeControlPath : undefined,
          signal,
          firstConnectOutage,
          closePromise,
        )
      : waitForApplication(child, dependencies, signal, closePromise)
    const applicationOutcome = application.then(
      status => ({ status, error: null }),
      error => ({ status: null, error }),
    )
    if (reconnect) {
      try {
        await dependencies.ensureFrontmost?.(
          child.pid,
          runDirectory,
          dependencies,
        )
      } catch (error) {
        signalChild(child, 'SIGTERM')
        const killTimer = dependencies.setTimeout(
          () => signalChild(child, 'SIGKILL'),
          FORCE_KILL_GRACE_MS,
        )
        await applicationOutcome
        dependencies.clearTimeout(killTimer)
        throw error
      }
    }
    const outcome = await applicationOutcome
    if (outcome.error) throw outcome.error
    const status = outcome.status
    let serialized
    try {
      serialized = await dependencies.readFile(resultPath, 'utf8')
    } catch (error) {
      if (status.code !== 0) {
        throw new Error(
          `${applicationExitMessage(status)} without a readable result: ${error.message}`,
        )
      }
      throw error
    }
    const result = parseTerminalSmokeResult(serialized, {
      reconnectRequired: reconnect,
      hostWakeRequired,
      failureRequired: failureRequired || failureScenario !== undefined,
    })
    /*
     * F13 — a policy is only proven when the *server* saw the dials it implies.
     *
     * The count comes from sshd's own log, not from the client's idea of how many times it
     * tried: a ladder wired to a policy that never reaches it still believes whatever it
     * reports, so a client-side count would agree with a broken client by construction.
     */
    if (reconnectPolicy !== undefined) {
      const dialProblems = reconnectPolicyDialChecks({
        policy: reconnectPolicy,
        scenario: failureScenario,
        fixture,
      })
      if (dialProblems.length > 0) {
        throw new Error(
          `reconnect policy ${JSON.stringify(reconnectPolicy)} not observed on the server: ` +
            dialProblems.join('; ') +
            daemonLogDetail(fixture),
        )
      }
    }
    /*
     * RC15 — a refused credential costs exactly one dial.
     *
     * Runs on every refusal scenario rather than behind a flag: this is a property the
     * product must always have, and the log it reads is already collected.
     */
    const refusalProblems = credentialRefusalDialChecks({
      scenario: failureScenario,
      fixture,
    })
    if (refusalProblems.length > 0) {
      throw new Error(
        `credential refusal spent more than one dial: ${refusalProblems.join('; ')}` +
          daemonLogDetail(fixture),
      )
    }
    /*
     * F09 — a scenario is only passed when the pane names the right machine.
     *
     * The harness already requires *a* structured reason; this is what makes the reason
     * specific to the break that was set up. Without it, `TARGET_AUTH_REJECTED` would pass
     * on a run that blamed the bastion.
     */
    if (failureScenario !== undefined) {
      const problems = compareFailureObservation(failureScenario, result.failureReason ?? {})
      if (problems.length > 0) {
        throw new Error(
          `failure scenario ${failureScenario} failed: ${problems.join('; ')}` +
            // The terminal's own report, verbatim: the comparison above says which field
            // disagreed, and this says what the product actually claimed — including the
            // message, which is the only place the Rust error kind is visible once the
            // classifier has turned it into a sentence.
            `\n[failureReason] ${JSON.stringify(result.failureReason ?? null)}` +
            daemonLogDetail(fixture),
        )
      }
    }
    return result
  } catch (error) {
    /*
     * F09 — a scenario that fails gets the servers' own words attached.
     *
     * Without this, "connect jump host failed: Connection reset by peer" is the only
     * evidence and it names neither side. sshd logs every accepted connection and every
     * refusal; reading it is what separates "the product retried a credential the server
     * refused" from "each attempt really was reset before authentication".
     */
    const failureScenarioDetail =
      failureScenario === undefined ? '' : daemonLogDetail(fixture)
    if (failureScenarioDetail !== '') {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`${message}${failureScenarioDetail}`, { cause: error })
    }
    if (hostWakeRequired) {
      let events = ''
      let heartbeats = ''
      try {
        events = await dependencies.readFile(
          path.join(runDirectory, 'host-wake.events.ndjson'),
          'utf8',
        )
      } catch {
        // Preserve the original smoke error when diagnostics are unavailable.
      }
      try {
        heartbeats = await dependencies.readFile(
          path.join(runDirectory, 'renderer-heartbeat.ndjson'),
          'utf8',
        )
      } catch {
        // Preserve the original smoke error when the independent signal is unavailable.
      }
      const diagnostics = []
      if (events.trim()) {
        diagnostics.push(
          `hostWakeEvents=${events.trim().split('\n').slice(-12).join('|')}`,
        )
      }
      if (heartbeats.trim()) {
        diagnostics.push(
          `rendererHeartbeats=${heartbeats.trim().split('\n').slice(-12).join('|')}`,
        )
      }
      if (diagnostics.length > 0) {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(
          `${message}; ${diagnostics.join('; ')}`,
          { cause: error },
        )
      }
    }
    throw error
  } finally {
    if (lateFixtureCleanups.length > 0) {
      let timer
      await Promise.race([
        Promise.allSettled(lateFixtureCleanups),
        new Promise(resolve => {
          timer = dependencies.setTimeout(resolve, FIXTURE_CLEANUP_GRACE_MS)
        }),
      ])
      if (timer !== undefined) dependencies.clearTimeout(timer)
    }
    try {
      if (agent) await agent.stop()
    } finally {
      try {
        await fixture?.stop()
      } finally {
        await rendererHeartbeat?.close()
        if (process.env.TERMINAL_SMOKE_KEEP_DIR === '1') {
          console.error(`[smoke] kept run directory: ${runDirectory}`)
        } else {
          await dependencies.rm(runDirectory, { recursive: true, force: true })
        }
      }
    }
  }
}

export const FRONTMOST_RETRY_LIMIT = 2
const FRONTMOST_PRECONDITION_FAILURE = /to be frontmost/

/**
 * True only for the frontmost precondition assertion.
 *
 * Retrying is licensed by that one failure and by nothing else: an
 * authentication rejection, a timeout or a content mismatch is a result, and
 * running the case again would turn "this is broken" into "eventually green".
 */
export function isFrontmostPreconditionFailure(error) {
  const message = error instanceof Error ? error.message : String(error)
  return FRONTMOST_PRECONDITION_FAILURE.test(message)
}

/**
 * The label a retry line is prefixed with: the matrix case name when the caller
 * passes one, otherwise the same name derived from the case's own options, so a
 * log line never claims to be a case that did not run.
 */
export function smokeCaseLabel({
  auth = 'key',
  firstConnectOutageHoldMs,
  hostWakeRequired = false,
  label,
  outageHoldMs,
  reconnect = false,
} = {}) {
  if (typeof label === 'string' && label !== '') return label
  if (firstConnectOutageHoldMs !== undefined) {
    return `${auth}-first-connect-outage`
  }
  if (!reconnect) return auth
  if (hostWakeRequired) return `${auth}-outage-wake-reconnect`
  if (outageHoldMs !== undefined) return `${auth}-outage-reconnect`
  return `${auth}-reconnect`
}

/**
 * Runs one smoke case, retrying it a bounded number of times when — and only
 * when — the window it just spawned never became frontmost.
 *
 * Nothing about the terminal is being tolerated here: on a hosted macOS runner
 * another application sometimes keeps focus across all eight accessibility
 * attempts, and that precondition is re-established by a fresh attempt, not by
 * weakening the assertion. Every attempt is announced, and the attempt that
 * finally passed is recorded on the result, so the evidence says how much of it
 * was a retry.
 */
export async function runTerminalSmoke(options = {}) {
  const attempts = FRONTMOST_RETRY_LIMIT + 1
  const label = smokeCaseLabel(options)
  let attempt = 1
  for (;;) {
    try {
      const result = await runTerminalSmokeAttempt(options)
      if (attempt === 1) return result
      console.log(
        `[${label}] attempt ${attempt}/${attempts} passed after a frontmost ` +
          'precondition failure',
      )
      return { ...result, attempt, frontmostRetries: attempt - 1 }
    } catch (error) {
      if (!isFrontmostPreconditionFailure(error) || attempt >= attempts) throw error
      console.log(
        `[${label}] attempt ${attempt + 1}/${attempts} after a frontmost ` +
          `precondition failure: ${error.message}`,
      )
      attempt += 1
    }
  }
}

/**
 * F13 — parse the two policy flags.
 *
 * Returns `undefined` when neither was given, so an ordinary run is unaffected. A flag
 * with a missing or non-numeric value throws: silently ignoring it would make
 * `--reconnect-attempts two` look like a run without a policy, which passes by proving
 * nothing.
 */
export function reconnectPolicyFromArgv(argv) {
  const read = flag => {
    if (!argv.includes(flag)) return undefined
    const raw = argv[argv.indexOf(flag) + 1]
    if (raw === undefined || !/^\d+$/.test(raw) || Number(raw) <= 0) {
      throw new Error(`${flag} must be a positive integer, got ${JSON.stringify(raw)}`)
    }
    return Number(raw)
  }
  const baseDelayMs = read('--reconnect-base-delay-ms')
  const maxAttempts = read('--reconnect-attempts')
  if (baseDelayMs === undefined && maxAttempts === undefined) return undefined
  return {
    ...(baseDelayMs === undefined ? {} : { baseDelayMs }),
    ...(maxAttempts === undefined ? {} : { maxAttempts }),
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isDirectRun) {
  const argv = process.argv.slice(2)
  const auth = argv.includes('--auth') ? argv[argv.indexOf('--auth') + 1] : 'key'
  const failureScenario = argv.includes('--scenario')
    ? argv[argv.indexOf('--scenario') + 1]
    : undefined
  /*
   * F13 — `--reconnect-attempts N` / `--reconnect-base-delay-ms N` ask the product to walk
   * a policy this harness then checks against the daemon's own dial count. Spelled as two
   * flags rather than one JSON blob so a typo is rejected at parse time (below) instead of
   * reaching the app as a missing field.
   */
  const reconnectPolicy = reconnectPolicyFromArgv(argv)
  runTerminalSmoke({
    reconnect: argv.includes('--reconnect'),
    release: argv.includes('--release'),
    failureRequired: argv.includes('--failure'),
    ...(failureScenario === undefined ? {} : { failureScenario }),
    ...(reconnectPolicy === undefined ? {} : { reconnectPolicy }),
    auth,
  })
    .then(result => {
      console.log(JSON.stringify(result, null, 2))
    })
    .catch(error => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    })
}
