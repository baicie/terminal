import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { access, mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

export const DEFAULT_TIMEOUT_MS = 10_000
export const AX_POLL_INTERVAL_MS = 100
export const AX_PROBE_TIMEOUT_MS = 3_000
export const NATIVE_AX_PROBE_COMPILE_TIMEOUT_MS = 15_000
export const CLEANUP_GRACE_MS = 3_000
/**
 * Options for removing the throwaway HOME a measurement ran in.
 *
 * WebKitGTK can leave a Mesa shader-cache writer alive for a short while after
 * the app closes, so a plain `rm` races that child and fails ENOTEMPTY *after*
 * the measurement itself succeeded (run 41475640293, Linux remote cold start).
 * Retrying lets the writer drain instead of turning a green measurement red.
 * The same policy is used by the shell-probe runner for the same reason.
 */
export const MEASUREMENT_DIRECTORY_CLEANUP_OPTIONS = {
  recursive: true,
  force: true,
  maxRetries: 20,
  retryDelay: 100,
}
export const READINESS_MODES = ['local', 'remote']
/**
 * File the app appends its staged startup timeline to. Every run gets its own
 * path inside the throwaway HOME, so two concurrent measurements cannot mix.
 */
export const STAGES_FILE_NAME = 'terminal-startup-stages.jsonl'
/** Stages quoted in a failure message. The whole timeline stays in the result. */
export const REPORTED_STAGE_LIMIT = 20
const STAGES_ENV_KEY = 'TERMINAL_STARTUP_STAGES_PATH'

/**
 * Per-stage latency budgets, in milliseconds.
 *
 * These are regression thresholds, not a readiness deadline: every number is
 * measured on a quiet machine (see docs/issue.md #65 for the distribution) and
 * then given headroom, so a stage that regresses shows up as a named violation
 * instead of disappearing into one 10-second number. A violation is reported,
 * never fatal - the readiness deadline stays the only pass/fail gate.
 *
 * "ssh-startup-settle" -> "ssh-startup-write-begin" is the deliberate 1000 ms
 * SSH_STARTUP_SETTLE_DELAY in src-tauri/src/session/ssh.rs; its budget is what
 * fails if someone grows that constant again.
 */
export const STAGE_BUDGETS = [
  ['frontend-boot', 'db-load-started', 2_000],
  ['db-load-started', 'ready', 2_000],
  ['ready', 'terminal-mounted', 3_000],
  ['session-create-requested', 'ssh-connect-start', 250],
  ['ssh-connect-start', 'ssh-tcp-handshake-done', 1_500],
  ['ssh-tcp-handshake-done', 'ssh-auth-done', 1_500],
  ['ssh-auth-done', 'ssh-pty-ready', 1_500],
  ['ssh-pty-ready', 'ssh-shell-first-output', 2_000],
  ['ssh-startup-settle', 'ssh-startup-write-begin', 1_500],
  ['ssh-startup-write-done', 'session-created', 500],
]

function stageTimeline(stages, name) {
  const found = stages.find(stage => stage.stage === name)
  return found === undefined ? null : found.atMs
}

function hasStage(stages, name) {
  return stages.some(stage => stage.stage === name)
}

/**
 * Compare the measured timeline with the per-stage budgets.
 *
 * A stage that never arrived is skipped rather than reported as a violation:
 * "this platform has no SSH stage" is not a latency regression, and turning it
 * into one would make every local run fail.
 */
export function evaluateStageBudgets(stages) {
  const violations = []
  const checked = []
  for (const [from, to, budgetMs] of STAGE_BUDGETS) {
    const start = stageTimeline(stages, from)
    const end = stageTimeline(stages, to)
    if (start === null || end === null) continue
    const elapsedMs = end - start
    checked.push({ from, to, elapsedMs, budgetMs })
    if (elapsedMs > budgetMs) violations.push({ from, to, elapsedMs, budgetMs })
  }
  return { checked, violations }
}
export const READINESS_TARGETS = ['window', 'terminal']
const PROJECT_ROOT = path.resolve(import.meta.dirname, '..')
export const NATIVE_AX_PROBE_SOURCE = path.join(
  PROJECT_ROOT,
  'scripts',
  'macos-ax-probe.swift',
)

export const ACCESSIBILITY_PROBE = pid => `
on flagString(value)
  if value then return "1"
  return "0"
end flagString

tell application "System Events"
  tell first process whose unix id is ${pid}
    if (count of windows) = 0 then return "0,0,0,0"
    set localTab to false
    set connectionReady to false
    set terminalInput to false
    set shellPrompt to false
    repeat with currentWindow in windows
      repeat with element in entire contents of currentWindow
        set itemText to ""
        try
          set itemText to (name of element as text)
        end try
        set itemDescription to ""
        try
          set itemDescription to (description of element as text)
        end try
        set itemValue to ""
        try
          set itemValue to (value of element as text)
        end try
        set itemRole to ""
        try
          set itemRole to (role description of element as text)
        end try
        set haystack to itemText & " " & itemDescription & " " & itemValue
        if haystack contains "Local" or haystack contains "本地终端" then set localTab to true
        if haystack contains "Connected" or haystack contains "已连接" then set connectionReady to true
        if ((itemRole contains "text field") or (itemRole contains "text area")) and (haystack contains "Terminal input" or haystack contains "xterm input") then set terminalInput to true
        if haystack contains "zsh" or haystack contains "% " or haystack contains "~%" then set shellPrompt to true
      end repeat
    end repeat
    return my flagString(localTab) & "," & my flagString(connectionReady) & "," & my flagString(terminalInput) & "," & my flagString(shellPrompt)
  end tell
end tell
`

const defaultDependencies = {
  access,
  clearTimeout: globalThis.clearTimeout,
  mkdtemp,
  now: () => Number(process.hrtime.bigint() / 1_000_000n),
  platform: process.platform,
  readFile,
  rm,
  setTimeout: globalThis.setTimeout,
  spawn,
  tempDirectory: os.tmpdir(),
}

function ensureAbsoluteAppPath(appPath) {
  if (typeof appPath !== 'string' || !path.isAbsolute(appPath)) {
    throw new Error('cold-start stopwatch requires an absolute --app-path')
  }
  return appPath
}

function ensureAbsolutePath(value, label) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) {
    throw new Error(`${label} must be an absolute path`)
  }
  return value
}

export function parseAccessibilityReadiness(serialized) {
  const flags = String(serialized).trim().split(',')
  if (flags.length !== 4) {
    throw new Error('AX probe must return exactly four readiness flags')
  }
  if (flags.some(flag => flag !== '0' && flag !== '1')) {
    throw new Error('AX readiness flags must be 0 or 1')
  }
  return {
    localTab: flags[0] === '1',
    connected: flags[1] === '1',
    terminalInput: flags[2] === '1',
    shellPrompt: flags[3] === '1',
  }
}

export function parseColdStartArguments(argv) {
  const option = name =>
    argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined
  const markerChecks = []
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] !== '--marker-check') continue
    const markerPath = argv[index + 1]
    const content = argv[index + 2]
    if (markerPath === undefined || content === undefined) {
      throw new Error('--marker-check requires a path and expected content')
    }
    markerChecks.push({ path: markerPath, content })
    index += 2
  }
  const axProbe = option('--ax-probe')
  const readinessMode = option('--readiness-mode')
  const readinessTarget = option('--readiness-target')
  const markerPath = option('--marker-path')
  const markerContent = option('--marker-content')
  const timeout = option('--timeout-ms')
  return {
    appPath: option('--app-path'),
    ...(axProbe === undefined ? {} : { axProbe }),
    ...(readinessMode === undefined ? {} : { readinessMode }),
    ...(readinessTarget === undefined ? {} : { readinessTarget }),
    ...(markerPath === undefined ? {} : { markerPath }),
    ...(markerContent === undefined ? {} : { markerContent }),
    ...(markerChecks.length === 0 ? {} : { markerChecks }),
    ...(timeout === undefined ? {} : { timeoutMs: Number(timeout) }),
  }
}

export function evaluateReadiness({
  readiness,
  markerReady,
  hasTerminalEvidence,
}) {
  // AX can prove that the application window and its terminal controls are
  // rendered. It cannot prove that a shell is alive: xterm paints the prompt
  // on a canvas and WebKit does not expose that canvas consistently.
  const windowReady = Boolean(
    readiness?.localTab && readiness?.connected && readiness?.terminalInput,
  )
  // A marker is only terminal evidence when the caller supplied it explicitly.
  // The default marker state is true when no marker was requested and must not
  // turn a window observation into a shell-ready claim.
  const terminalReady = Boolean(hasTerminalEvidence && markerReady)
  return { windowReady, terminalReady }
}

function isReady(
  readiness,
  readinessMode,
  readinessTarget,
  markerReady,
  hasTerminalEvidence,
) {
  const state = evaluateReadiness({
    readiness,
    markerReady,
    hasTerminalEvidence,
  })
  // Remote cold-start always uses an independent end-to-end marker. In local
  // strict mode the same marker contract is opt-in via readinessTarget.
  if (readinessMode === 'remote' || readinessTarget === 'terminal') {
    return state.terminalReady
  }
  return state.windowReady
}

async function isMarkerReady(markerPath, markerContent, dependencies) {
  if (markerPath === undefined) return markerContent === undefined
  try {
    if (markerContent === undefined) {
      await dependencies.access(markerPath)
      return true
    }
    const actualContent = await dependencies.readFile(markerPath, 'utf8')
    return actualContent === markerContent
  } catch {
    return false
  }
}

export function describeStages(stages, limit = REPORTED_STAGE_LIMIT) {
  if (!Array.isArray(stages) || stages.length === 0) return 'none recorded'
  const reported = stages.slice(-limit)
  const suffix =
    stages.length > reported.length ? ` (+${stages.length - reported.length} earlier)` : ''
  return (
    reported.map(stage => `${stage.stage}@${stage.atMs}ms`).join(' -> ') + suffix
  )
}

/**
 * Read the staged timeline the app wrote. A missing file means the app never
 * reached its first stage, and a torn last line means the process was killed
 * mid-write: neither is a harness failure, so both are reported as such instead
 * of throwing away the stages that did land.
 */
export async function readStages(stagesPath, dependencies) {
  let text
  try {
    text = await dependencies.readFile(stagesPath, 'utf8')
  } catch {
    return []
  }
  const stages = []
  for (const line of String(text).split('\n')) {
    if (line.trim() === '') continue
    let parsed
    try {
      parsed = JSON.parse(line)
    } catch {
      continue
    }
    if (typeof parsed?.at_ms !== 'number' || typeof parsed?.stage !== 'string') continue
    stages.push({
      atMs: parsed.at_ms,
      stage: parsed.stage,
      detail: typeof parsed.detail === 'string' ? parsed.detail : '',
    })
  }
  return stages
}

async function areMarkersReady(markerChecks, dependencies) {
  for (const check of markerChecks ?? []) {
    if (!(await isMarkerReady(check.path, check.content, dependencies))) {
      return false
    }
  }
  return true
}

async function terminateAndReap(child, closePromise, dependencies, graceMs) {
  terminate(child, 'SIGTERM')
  try {
    await waitForChildClose(closePromise, dependencies, graceMs)
    return
  } catch {
    terminate(child, 'SIGKILL')
    await waitForChildClose(closePromise, dependencies, graceMs).catch(() => {})
  }
}

function runAccessibilityProbe(
  pid,
  dependencies,
  { mode = 'native', nativeProbePath } = {},
  timeoutMs = AX_PROBE_TIMEOUT_MS,
) {
  return new Promise((resolve, reject) => {
    let child
    const command = mode === 'native' ? nativeProbePath : 'osascript'
    const args =
      mode === 'native' ? [String(pid)] : ['-e', ACCESSIBILITY_PROBE(pid)]
    if (typeof command !== 'string' || command.length === 0) {
      reject(new Error('native AX probe path is required'))
      return
    }
    try {
      child = dependencies.spawn(command, args, {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      reject(new Error(`AX probe could not start: ${error.message}`))
      return
    }
    let output = ''
    let errorOutput = ''
    let timeout
    let timedOut = false
    let resolveClosed
    const closePromise = new Promise(resolveClose => {
      resolveClosed = resolveClose
    })
    const clearProbeTimeout = () => {
      if (timeout !== undefined) dependencies.clearTimeout(timeout)
    }
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', chunk => (output += chunk))
    child.stderr?.on('data', chunk => (errorOutput += chunk))
    child.once('error', error => {
      clearProbeTimeout()
      if (timedOut) return
      reject(new Error(`AX probe failed: ${error.message}`))
    })
    child.once('close', code => {
      clearProbeTimeout()
      resolveClosed()
      if (timedOut) return
      if (code !== 0) {
        reject(
          new Error(
            `AX probe exited with code ${String(code)}${errorOutput.trim() ? `: ${errorOutput.trim()}` : ''}`,
          ),
        )
        return
      }
      try {
        resolve(parseAccessibilityReadiness(output))
      } catch (error) {
        reject(error)
      }
    })
    timeout = dependencies.setTimeout(() => {
      timedOut = true
      void (async () => {
        await terminateAndReap(
          child,
          closePromise,
          dependencies,
          dependencies.probeCleanupGraceMs ?? CLEANUP_GRACE_MS,
        )
        reject(new Error(`AX probe timed out after ${timeoutMs} ms`))
      })()
    }, timeoutMs)
  })
}

function compileNativeAccessibilityProbe(
  outputPath,
  dependencies,
  timeoutMs = NATIVE_AX_PROBE_COMPILE_TIMEOUT_MS,
) {
  return new Promise((resolve, reject) => {
    let child
    try {
      child = dependencies.spawn(
        'swiftc',
        [
          NATIVE_AX_PROBE_SOURCE,
          '-framework',
          'ApplicationServices',
          '-O',
          '-o',
          outputPath,
        ],
        {
          cwd: PROJECT_ROOT,
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      )
    } catch (error) {
      reject(
        new Error(`native AX probe compiler could not start: ${error.message}`),
      )
      return
    }
    let errorOutput = ''
    let timeout
    let timedOut = false
    let resolveClosed
    const closePromise = new Promise(resolveClose => {
      resolveClosed = resolveClose
    })
    const clearCompileTimeout = () => {
      if (timeout !== undefined) dependencies.clearTimeout(timeout)
    }
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', chunk => (errorOutput += chunk))
    child.once('error', error => {
      clearCompileTimeout()
      if (timedOut) return
      reject(new Error(`native AX probe compiler failed: ${error.message}`))
    })
    child.once('close', (code, signal) => {
      clearCompileTimeout()
      resolveClosed()
      if (timedOut) return
      if (code !== 0) {
        reject(
          new Error(
            `native AX probe compiler exited with code ${String(code)}${signal ? ` (${signal})` : ''}${errorOutput.trim() ? `: ${errorOutput.trim()}` : ''}`,
          ),
        )
        return
      }
      resolve()
    })
    timeout = dependencies.setTimeout(() => {
      timedOut = true
      void (async () => {
        await terminateAndReap(
          child,
          closePromise,
          dependencies,
          dependencies.probeCleanupGraceMs ?? CLEANUP_GRACE_MS,
        )
        reject(
          new Error(`native AX probe compiler timed out after ${timeoutMs} ms`),
        )
      })()
    }, timeoutMs)
  })
}

function terminate(child, signal = 'SIGTERM') {
  try {
    child.kill(signal)
  } catch {
    // The child may have exited between readiness and cleanup.
  }
}

function wait(dependencies, delayMs) {
  return new Promise(resolve => dependencies.setTimeout(resolve, delayMs))
}

/**
 * A window that never exposes any readiness marker is almost always a UI that
 * rendered nothing, because a binary produced by `pnpm tauri build` embeds the
 * frontend while one produced by a bare `cargo build` loads build.devUrl from
 * the Vite dev server. The two binaries are otherwise indistinguishable, so
 * this explains the failure instead of guessing the build mode beforehand.
 */
function describeStalledReadiness(readiness, readinessTarget) {
  if (!readiness) return ''
  if (readinessTarget === 'terminal') return ''
  if (Object.values(readiness).some(Boolean)) return ''
  return (
    '. The window exposed no terminal readiness at all, which means the UI ' +
    'never rendered. If this binary came from `cargo build` rather than ' +
    '`pnpm tauri build`, it loads build.devUrl and needs `pnpm dev:frontend` ' +
    'running; a `pnpm tauri build` binary embeds its frontend and needs nothing.'
  )
}

function waitForChildClose(closePromise, dependencies, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = dependencies.setTimeout(() => {
      reject(
        new Error(
          `application did not exit within ${timeoutMs} ms after SIGTERM`,
        ),
      )
    }, timeoutMs)
    closePromise.then(
      () => {
        dependencies.clearTimeout(timer)
        resolve()
      },
      error => {
        dependencies.clearTimeout(timer)
        reject(error)
      },
    )
  })
}

async function sha256(filePath, dependencies) {
  const contents = await dependencies.readFile(filePath)
  return createHash('sha256').update(contents).digest('hex')
}

export async function runColdStartStopwatch({
  appPath,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  cleanupGraceMs = CLEANUP_GRACE_MS,
  axProbe = 'native',
  readinessMode = 'local',
  readinessTarget,
  homeDirectory,
  markerPath,
  markerContent,
  markerChecks,
  environment = {},
  unsetEnvironmentKeys = [],
  dependencies: overrides = {},
} = {}) {
  const dependencies = { ...defaultDependencies, ...overrides }
  const macOs = dependencies.platform === 'darwin'
  const linux = dependencies.platform === 'linux'
  const effectiveAxProbe = macOs ? axProbe : 'none'
  if (!macOs && !linux) {
    throw new Error('cold-start stopwatch is supported on macOS and Linux only')
  }
  if (linux && readinessMode !== 'remote') {
    throw new Error(
      'Linux cold-start stopwatch requires remote readiness with marker evidence',
    )
  }
  const executable = ensureAbsoluteAppPath(appPath)
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
    throw new Error('cold-start stopwatch timeout must be a positive integer')
  }
  if (!Number.isSafeInteger(cleanupGraceMs) || cleanupGraceMs < 1) {
    throw new Error(
      'cold-start stopwatch cleanup grace must be a positive integer',
    )
  }
  if (axProbe !== 'native' && axProbe !== 'osascript' && axProbe !== 'none') {
    throw new Error(
      'cold-start stopwatch AX probe must be native or osascript; none is only valid for remote or strict terminal readiness',
    )
  }
  if (
    axProbe === 'none' &&
    readinessMode !== 'remote' &&
    readinessTarget !== 'terminal'
  ) {
    throw new Error(
      'AX probe none requires remote or strict terminal readiness',
    )
  }
  if (!READINESS_MODES.includes(readinessMode)) {
    throw new Error(
      `cold-start stopwatch readiness mode must be local or remote`,
    )
  }
  const effectiveReadinessTarget =
    readinessTarget ?? (readinessMode === 'remote' ? 'terminal' : 'window')
  if (!READINESS_TARGETS.includes(effectiveReadinessTarget)) {
    throw new Error(
      'cold-start stopwatch readiness target must be window or terminal',
    )
  }
  if (readinessMode === 'remote' && effectiveReadinessTarget !== 'terminal') {
    throw new Error('remote cold-start stopwatch requires terminal readiness')
  }
  const shouldProbeAx =
    macOs &&
    effectiveAxProbe !== 'none' &&
    !(readinessMode === 'local' && effectiveReadinessTarget === 'terminal')
  const reportedAxProbe = shouldProbeAx ? effectiveAxProbe : 'none'
  await dependencies.access(executable)
  const suppliedHome =
    homeDirectory === undefined
      ? undefined
      : ensureAbsolutePath(homeDirectory, 'cold-start stopwatch home directory')
  const requiredMarker =
    markerPath === undefined
      ? undefined
      : ensureAbsolutePath(markerPath, 'cold-start stopwatch marker path')
  if (markerContent !== undefined && markerPath === undefined) {
    throw new Error('cold-start stopwatch marker content requires marker path')
  }
  if (
    markerChecks !== undefined &&
    (!Array.isArray(markerChecks) ||
      markerChecks.some(
        check =>
          typeof check !== 'object' ||
          check === null ||
          typeof check.path !== 'string' ||
          typeof check.content !== 'string' ||
          check.content.length === 0,
      ))
  ) {
    throw new Error('cold-start stopwatch marker checks must be valid')
  }
  const requiredMarkerChecks = (markerChecks ?? []).map(check => ({
    path: ensureAbsolutePath(
      check.path,
      'cold-start stopwatch marker check path',
    ),
    content: check.content,
  }))
  const hasTerminalEvidence =
    requiredMarker !== undefined || requiredMarkerChecks.length > 0
  if (
    readinessMode === 'local' &&
    effectiveReadinessTarget === 'terminal' &&
    !hasTerminalEvidence
  ) {
    throw new Error(
      'local terminal readiness requires marker or marker-check evidence',
    )
  }
  if (
    markerContent !== undefined &&
    (typeof markerContent !== 'string' || markerContent.length === 0)
  ) {
    throw new Error(
      'cold-start stopwatch marker content must be a non-empty string',
    )
  }
  if (
    effectiveReadinessTarget === 'terminal' &&
    ((requiredMarker !== undefined &&
      (await isMarkerReady(requiredMarker, markerContent, dependencies))) ||
      (
        await Promise.all(
          requiredMarkerChecks.map(check =>
            isMarkerReady(check.path, check.content, dependencies),
          ),
        )
      ).some(Boolean))
  ) {
    throw new Error(
      'cold-start stopwatch terminal marker already exists with expected content; remove the stale marker before starting',
    )
  }
  const binarySha256 = await sha256(executable, dependencies)
  const home =
    suppliedHome ??
    (await dependencies.mkdtemp(
      path.join(dependencies.tempDirectory, 'terminal-cold-start-'),
    ))
  const stagesPath = path.join(home, STAGES_FILE_NAME)
  const ownsHome = suppliedHome === undefined
  const nativeProbePath = path.join(home, 'terminal-macos-ax-probe')
  let requestStartedAt = null
  let child
  let spawnStartedAt = null
  let lastReadiness = null
  let lastProbeError = null
  let lastStages = []
  let firstStageSeenMs = null
  let lastMarkerReady = requiredMarker === undefined
  let lastWindowReady = false
  let lastTerminalReady = false
  let settled = false
  let timeoutTimer
  let childClosed = false
  let terminationRequested = false
  let resolveChildClosed
  const childClosePromise = new Promise(resolve => {
    resolveChildClosed = resolve
  })
  const stopChild = () => {
    if (!child || terminationRequested || childClosed) return
    terminationRequested = true
    terminate(child)
  }

  const finishCleanup = async primaryError => {
    try {
      if (timeoutTimer !== undefined) dependencies.clearTimeout(timeoutTimer)
      if (child && !childClosed) {
        stopChild()
        try {
          await waitForChildClose(
            childClosePromise,
            dependencies,
            cleanupGraceMs,
          )
        } catch (error) {
          // A Tauri process can ignore or outlive SIGTERM while WebKit is still
          // tearing down. Escalate once so a failed probe cannot leak a desktop
          // process into the next run, but preserve the original cleanup error
          // when the child still refuses to report close.
          if (!childClosed) terminate(child, 'SIGKILL')
          try {
            await waitForChildClose(
              childClosePromise,
              dependencies,
              cleanupGraceMs,
            )
          } catch {
            // The caller still receives the first, more useful timeout error.
          }
          throw error
        }
      }
      if (ownsHome) {
        await dependencies.rm(home, MEASUREMENT_DIRECTORY_CLEANUP_OPTIONS)
      }
    } catch (cleanupError) {
      // Cleanup must not replace the readiness failure: the sample's stages,
      // probe and binary SHA are the only evidence that failure produced.
      if (primaryError && typeof primaryError === 'object') {
        primaryError.cleanupError =
          cleanupError instanceof Error
            ? cleanupError.message
            : String(cleanupError)
        return
      }
      throw cleanupError
    }
  }

  let primaryError = null
  try {
    if (shouldProbeAx && axProbe === 'native') {
      await compileNativeAccessibilityProbe(
        nativeProbePath,
        dependencies,
        dependencies.nativeAxProbeCompileTimeoutMs ??
          NATIVE_AX_PROBE_COMPILE_TIMEOUT_MS,
      )
      await dependencies.access(nativeProbePath)
    }
    requestStartedAt = dependencies.now()
    child = dependencies.spawn(executable, [], {
      cwd: PROJECT_ROOT,
      env: (() => {
        const childEnvironment = {
          ...process.env,
          ...environment,
          HOME: home,
          // Always ours: the timeline is what attributes a readiness timeout to
          // a stage, so it cannot be skipped by a caller's environment.
          [STAGES_ENV_KEY]: stagesPath,
        }
        for (const key of unsetEnvironmentKeys) delete childEnvironment[key]
        return childEnvironment
      })(),
      shell: false,
      stdio: process.env.TERMINAL_DEBUG_SSH_PROFILE ? 'inherit' : 'ignore',
    })
    const result = await new Promise((resolve, reject) => {
      let closed = false
      let closeCode = null
      let closeSignal = null

      const fail = error => {
        if (settled) return
        settled = true
        stopChild()
        // Every failure exit gets the same build identity and timeline. The
        // stress wrapper used to reconstruct failed samples from a whitelist,
        // so only readiness timeouts carried these facts and every other
        // failure became `binarySha256=unknown` (Issue #185).
        if (error && typeof error === 'object') {
          if (error.sourceSha === undefined) {
            error.sourceSha = dependencies.sourceSha ?? null
          }
          if (error.sourceFingerprint === undefined) {
            error.sourceFingerprint = dependencies.sourceFingerprint ?? null
          }
          if (error.binarySha256 === undefined) {
            error.binarySha256 = binarySha256
          }
          if (error.stages === undefined) {
            error.stages = lastStages
          }
          if (error.probe === undefined) {
            error.probe = {
              readiness: lastReadiness,
              readinessTarget: effectiveReadinessTarget,
              axProbe: reportedAxProbe,
              windowReady: lastWindowReady,
              terminalReady: lastTerminalReady,
              markerReady: lastMarkerReady,
            }
          }
        }
        reject(error)
      }

      /**
       * Split the elapsed time into "before the front end ran" and "inside the app".
       *
       * Not a diagnostic nicety: measured on run 43861936042, the app's own stages ended
       * at 2612 ms while the watcher did not see `frontend-boot` until 7387 ms. The
       * deadline was spent before the product had started doing anything, and the
       * message blamed the product. A sample that fails this way must be legible as a
       * warm-up/runner sample without anyone loosening the gate to make it pass.
       */
      const budgetSplit = () => {
        const inAppMs =
          lastStages.length > 0
            ? Math.max(...lastStages.map(stage => Number(stage.atMs ?? 0)))
            : null
        // `atMs` is an offset from the **front end's** origin, so it says nothing about
        // the wall clock before the front end existed. The one thing it can be compared
        // with is the budget: whatever the app did not spend, the wait spent elsewhere.
        //
        // An earlier version added `inAppMs` to `firstStageSeenMs`, which is itself the
        // spawn-to-first-observation distance and therefore *already includes* the app's
        // timeline. The sum double-counted and could exceed the budget it was meant to
        // explain — e.g. "8000 ms ... spent before the front end's first stage (wall
        // clock at last stage: 2100 ms)" in the same sentence.
        const outsideAppMs =
          inAppMs === null ? null : Math.max(0, timeoutMs - inAppMs)
        return { inAppMs, outsideAppMs }
      }

      const failReadinessTimeout = () => {
        if (spawnStartedAt === null) {
          fail(
            new Error(
              `application did not emit a spawn event within ${timeoutMs} ms`,
            ),
          )
          return
        }
        const details =
          lastProbeError ??
          JSON.stringify({
            readiness: lastReadiness,
            readinessTarget: effectiveReadinessTarget,
            // Without this the report reads as "the window was not ready" even
            // when no window probe ever ran, which is what a remote run does.
            axProbe: reportedAxProbe,
            windowReady: lastWindowReady,
            terminalReady: lastTerminalReady,
            markerReady: lastMarkerReady,
          })
        const readinessLabel =
          effectiveReadinessTarget === 'terminal' ? 'terminal' : 'window'
        // The stage list is the evidence the probe state cannot carry: a
        // stalled WebView, a slow handshake and a shell that never spoke all
        // look identical in the readiness flags.
        // Three different failures look identical in the readiness flags, so
        // the message names which one this was. `first stage at N ms` alone
        // cannot tell a WebView that never rendered from one that rendered and
        // then stalled before the shell spoke (Issue #65/#157):
        //
        //   no stage ever arrived          -> the front end never evaluated at all
        //   frontend-boot present, nothing
        //     after `ready` within budget  -> the app came up, the SSH path stalled
        //   no `ready` stage               -> the database bootstrap stalled
        //
        // The four cases need opposite fixes, so they must not share a sentence.
        const stageNames = lastStages.map(stage => stage.stage)
        const reachedFrontend = hasStage(lastStages, 'frontend-boot')
        const reachedReady = hasStage(lastStages, 'ready')
        const reachedMounted = hasStage(lastStages, 'terminal-mounted')
        const requestedSession = stageNames.includes('session-create-requested')
        const sessionCreated = stageNames.includes('session-created')
        const enteredSsh = stageNames.includes('ssh-connect-start')
        // ## Where the time went, so a failure names its own cause
        //
        // Measured on run 43861936042: the app's own timeline finished at
        // `session-created@2612ms` — comfortably inside the budget — while the watcher
        // did not see `frontend-boot` until **7387 ms**. The 10 s deadline was spent
        // almost entirely *before* the front end's first stage, so the failure said
        // "never reached db ready" about a front end that had run in 2.6 s.
        //
        // That misdirection is what invites "raise the timeout". The split below makes
        // the two halves visible instead: pre-frontend time is the WebView getting to
        // the bundle (a runner/warm-up property), and in-app time is the product. A
        // sample that fails only because the former was slow is then legible as such
        // without loosening the gate.
        const { inAppMs, outsideAppMs } = budgetSplit()
        const stageSummary =
          `stages: ${describeStages(lastStages)}`
          + (firstStageSeenMs === null
            ? '; no stage ever arrived'
            : `; first stage at ${firstStageSeenMs} ms`)
          + (inAppMs === null
            ? ''
            : `; the app's own stages ended at ${inAppMs} ms of the ${timeoutMs} ms budget, `
              + `leaving ${outsideAppMs} ms that the wait spent outside the app's own timeline`)
          + '; '
          + (!reachedFrontend
            ? 'the front end never evaluated (WebView never ran the bundle)'
            : !reachedReady
              ? 'the front end evaluated but never reached db ready'
              : !reachedMounted
                ? 'the app reached db ready but no terminal surface mounted; the restored tab or its host never became usable'
                : !requestedSession
                  ? 'the app reached db ready but never requested the session'
                  : !enteredSsh
                    ? // `session-created` resolves the frontend command; it
                      // does not prove a remote transport existed. Keep this
                      // separate from authentication and PTY failures so a
                      // local session launched for a missing tab is not called
                      // an SSH failure (Issue #179).
                      sessionCreated
                      ? 'the app requested and created a session, but no SSH stage was ever recorded; the session was not an SSH transport'
                      : 'the app requested the session, but no SSH stage was ever recorded before the deadline'
                    : stageNames.includes('ssh-pty-ready') &&
                        !stageNames.includes('ssh-shell-first-output')
                      ? 'the SSH PTY became ready, but the remote shell produced no output before the deadline'
                      : stageNames.includes('ssh-shell-first-output')
                        ? 'the remote shell produced output, but the prompt marker did not complete'
                        : 'the app requested the session and entered the SSH path, but it did not reach the PTY before the deadline')
        const timeoutError = new Error(
          `${readinessLabel} readiness did not complete within ${timeoutMs} ms${details ? ` (last probe: ${details})` : ''} (${stageSummary})` +
            describeStalledReadiness(
              lastReadiness,
              effectiveReadinessTarget,
            ),
        )
        // The human message is intentionally bounded, but the evidence must
        // not be: a failed sample used to discard the parsed stages (and their
        // details), so `session-created@1459ms` could not be tied to a local or
        // SSH session after the fact.
        timeoutError.stages = lastStages
        timeoutError.probe = {
          readiness: lastReadiness,
          readinessTarget: effectiveReadinessTarget,
          axProbe: reportedAxProbe,
          windowReady: lastWindowReady,
          terminalReady: lastTerminalReady,
          markerReady: lastMarkerReady,
        }
        fail(timeoutError)
      }

      const poll = async () => {
        while (!settled && !closed) {
          if (spawnStartedAt === null) return
          try {
            if (shouldProbeAx) {
              lastReadiness = await runAccessibilityProbe(
                child.pid,
                dependencies,
                {
                  mode: axProbe,
                  nativeProbePath,
                },
                dependencies.axProbeTimeoutMs ?? AX_PROBE_TIMEOUT_MS,
              )
              lastProbeError = null
            } else {
              // Linux runners do not expose macOS Accessibility APIs, and a
              // remote marker run does not need AX at all. In both cases the
              // marker is the end-to-end signal: startup writes the first
              // marker, then the prompt command travels through the Tauri
              // WebView, SSH PTY and terminal output before the second marker
              // is written.
              lastReadiness = null
              lastProbeError = null
            }
          } catch (error) {
            // Window readiness may use AX, but strict terminal readiness is
            // established by an end-to-end marker. Keep probe failures for
            // timeout reporting and continue polling the marker.
            lastProbeError =
              error instanceof Error ? error.message : String(error)
          }
          try {
            lastMarkerReady =
              (await isMarkerReady(
                requiredMarker,
                markerContent,
                dependencies,
              )) && (await areMarkersReady(requiredMarkerChecks, dependencies))
          } catch (error) {
            lastMarkerReady = false
            lastProbeError =
              error instanceof Error ? error.message : String(error)
          }
          if (settled) return
          lastStages = await readStages(stagesPath, dependencies)
          const readyNow = dependencies.now()
          if (firstStageSeenMs === null && lastStages.length > 0) {
            // The stage file records offsets from the front end's origin, and
            // `frontend-boot` is by definition 0. The distance from process
            // spawn to that origin is only observable by the watcher, but it
            // polls every AX_POLL_INTERVAL_MS, so this value can overstate
            // WebView startup by up to one poll interval. Stage *budgets* use
            // the app's own offsets and are unaffected.
            firstStageSeenMs = readyNow - spawnStartedAt
          }
          if (readyNow - spawnStartedAt >= timeoutMs) {
            failReadinessTimeout()
            return
          }
          const readinessState = evaluateReadiness({
            readiness: lastReadiness,
            markerReady: lastMarkerReady,
            hasTerminalEvidence,
          })
          lastWindowReady = readinessState.windowReady
          lastTerminalReady = readinessState.terminalReady
          if (
            isReady(
              lastReadiness,
              readinessMode,
              effectiveReadinessTarget,
              lastMarkerReady,
              hasTerminalEvidence,
            )
          ) {
            settled = true
            resolve({
              ok: true,
              appPath: executable,
              sourceSha: dependencies.sourceSha ?? null,
              sourceFingerprint: dependencies.sourceFingerprint ?? null,
              binarySha256,
              capturedAt: new Date().toISOString(),
              pid: child.pid,
              measuredFrom: 'child-spawn-event',
              axProbe: reportedAxProbe,
              readinessMode,
              readinessTarget: effectiveReadinessTarget,
              readyAt:
                readinessMode === 'remote' ||
                effectiveReadinessTarget === 'terminal'
                  ? 'terminal'
                  : 'window',
              markerPath: requiredMarker ?? null,
              markerReady: lastMarkerReady,
              markerChecks: requiredMarkerChecks.map(check => ({
                path: check.path,
                content: check.content,
                ready: true,
              })),
              requestToReadyMs: readyNow - requestStartedAt,
              spawnToReadyMs: readyNow - spawnStartedAt,
              firstStageSeenMs,
              // The two halves of the budget. A sample that fails with a large
              // `outsideAppMs` and a small `inAppMs` is a runner/warm-up sample, not a
              // product regression — and that must be readable without re-deriving it.
              ...budgetSplit(),
              stages: lastStages,
              // Recorded, not enforced: the readiness deadline remains the gate.
              stageBudgets: evaluateStageBudgets(lastStages),
              windowReady: lastWindowReady,
              terminalReady: lastTerminalReady,
              readiness: lastReadiness,
            })
            stopChild()
            return
          }
          await wait(dependencies, AX_POLL_INTERVAL_MS)
        }
      }

      child.once('spawn', () => {
        spawnStartedAt = dependencies.now()
        void poll()
      })
      child.once('error', error =>
        fail(new Error(`application failed to start: ${error.message}`)),
      )
      child.once('close', (code, signal) => {
        closed = true
        childClosed = true
        resolveChildClosed()
        closeCode = code
        closeSignal = signal
        if (!settled) {
          if (spawnStartedAt === null) {
            fail(new Error('application did not emit a spawn event'))
          } else {
            fail(
              new Error(
                `application exited with code ${String(closeCode)}${closeSignal ? ` (${closeSignal})` : ''} before ${effectiveReadinessTarget} readiness`,
              ),
            )
          }
        }
      })
      timeoutTimer = dependencies.setTimeout(() => {
        failReadinessTimeout()
      }, timeoutMs)
    })
    return result
  } catch (error) {
    primaryError = error
    throw error
  } finally {
    await finishCleanup(primaryError)
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isDirectRun) {
  const argv = process.argv.slice(2)
  let options
  try {
    options = parseColdStartArguments(argv)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
    options = null
  }
  if (options)
    runColdStartStopwatch(options)
      .then(result => {
        console.log(JSON.stringify(result, null, 2))
      })
      .catch(error => {
        console.error(error instanceof Error ? error.message : String(error))
        process.exitCode = 1
      })
}
