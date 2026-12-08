import type { InspectorExec, InspectorExecResult } from './inspector-probe'
import type { ProbePlatform } from './server-inspector'
import { PROBE_TTL_MS, platformFor } from './server-inspector'
import {
  classifyFailure,
  errorText,
  isCancelledError,
  type ProbeFailure,
} from './inspector-failure'
import {
  diagnosticProbeKind,
  parseLogOutput,
  parseProcessOutput,
  type DiagnosticSnapshot,
  type DiagnosticView,
} from './diagnostic'

export type DiagnosticOutcome =
  | { ok: true; result: DiagnosticSnapshot }
  | ProbeFailure

export interface DiagnosticProbeOptions {
  hostId: string
  sessionId: string
  requestId: string
  view: DiagnosticView
  now?: () => number
  detectTimeoutMs?: number
  probeTimeoutMs?: number
}

const DEFAULT_DETECT_TIMEOUT_MS = 4_000
const DEFAULT_PROCESS_TIMEOUT_MS = 8_000
const DEFAULT_LOG_TIMEOUT_MS = 15_000

export async function runDiagnosticProbe(
  exec: InspectorExec,
  options: DiagnosticProbeOptions,
): Promise<DiagnosticOutcome> {
  const now = options.now ?? (() => Date.now())
  const detectTimeout = options.detectTimeoutMs ?? DEFAULT_DETECT_TIMEOUT_MS
  const probeTimeout =
    options.probeTimeoutMs ??
    (options.view === 'logs'
      ? DEFAULT_LOG_TIMEOUT_MS
      : DEFAULT_PROCESS_TIMEOUT_MS)

  let detected: InspectorExecResult | null = null
  let detectError: unknown = null
  try {
    detected = await exec.exec(
      options.sessionId,
      options.requestId,
      'detect',
      detectTimeout,
    )
  } catch (error) {
    if (isCancelledError(error)) {
      return { ok: false, reason: 'cancelled', message: errorText(error) }
    }
    detectError = error
  }

  let detectedOutput = detected?.stdout.trim() ?? ''
  if (detectedOutput === '') {
    try {
      const windowsDetect = await exec.exec(
        options.sessionId,
        options.requestId,
        'detect-windows',
        detectTimeout,
      )
      if (windowsDetect.stdout.trim() !== '') {
        detected = windowsDetect
        detectedOutput = windowsDetect.stdout.trim()
      }
    } catch (error) {
      if (isCancelledError(error)) {
        return { ok: false, reason: 'cancelled', message: errorText(error) }
      }
      detectError ??= error
    }
  }

  if (detected === null) {
    return {
      ok: false,
      reason: 'disconnected',
      message: detectError ? errorText(detectError) : 'The session did not answer.',
    }
  }

  const platform: ProbePlatform | null = platformFor(detectedOutput)
  if (platform === null) {
    return {
      ok: false,
      reason: detectedOutput ? 'unsupported-platform' : 'disconnected',
      message: detectedOutput
        ? `The inspector has no diagnostic probe for "${detectedOutput}".`
        : 'The session did not answer.',
      ...(detectedOutput ? { platform: detectedOutput } : {}),
    }
  }

  let probed: InspectorExecResult
  try {
    probed = await exec.exec(
      options.sessionId,
      options.requestId,
      diagnosticProbeKind(platform, options.view),
      probeTimeout,
    )
  } catch (error) {
    if (isCancelledError(error)) {
      return {
        ok: false,
        reason: 'cancelled',
        message: errorText(error),
        platform,
      }
    }
    return {
      ok: false,
      reason: 'timeout',
      message: errorText(error),
      platform,
    }
  }

  const empty = probed.stdout.trim().length === 0
  if (
    empty &&
    probed.exitCode !== null &&
    probed.exitCode !== 0 &&
    probed.stderr.trim().length > 0
  ) {
    const classified = classifyFailure(probed.stderr, probed.exitCode)
    return {
      ok: false,
      reason: classified.reason,
      message: classified.message,
      platform,
    }
  }
  let truncated = false
  let parsedNotes: string[] = []
  let payload: Pick<DiagnosticSnapshot, 'processes' | 'logs'>
  if (options.view === 'processes') {
    const parsed = parseProcessOutput(probed.stdout, platform)
    truncated = parsed.truncated
    parsedNotes = parsed.notes
    payload = { processes: parsed.processes }
  } else {
    const parsed = parseLogOutput(probed.stdout, platform)
    truncated = parsed.truncated
    parsedNotes = parsed.notes
    payload = { logs: parsed.logs }
  }
  const notes = new Set(parsedNotes)
  if (empty) {
    notes.add(
      options.view === 'processes'
        ? 'The host returned no readable process rows'
        : 'The host returned no readable log entries',
    )
  }
  const result: DiagnosticSnapshot = {
    hostId: options.hostId,
    sessionId: options.sessionId,
    platform,
    observedAt: now(),
    view: options.view,
    ttlMs: PROBE_TTL_MS,
    source: [detected.command, probed.command],
    truncated,
    notes: [...notes],
    ...payload,
  }
  return { ok: true, result }
}
