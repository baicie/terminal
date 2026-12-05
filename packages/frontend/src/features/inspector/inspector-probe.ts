/**
 * Running one Inspector probe over a real SSH session.
 *
 * ## Why this goes through `session_exec` and what that guarantees
 *
 * The design requires that a probe must not pollute the interactive shell or the
 * OUTPUT ACK stream. `session_exec` opens a **separate exec channel** on the same
 * connection, so the probe's bytes never enter the shell the user is typing into and
 * never touch the ack accounting for the terminal's own output.
 *
 * ## The three rules this enforces
 *
 * 1. **One probe per host.** A second refresh while one is running is refused rather
 *    than queued: two probes would double the load on a server the user may be
 *    debugging, and their results would interleave.
 * 2. **A host switch cancels the old probe, and the old result is dropped.** A result
 *    that lands after the user moved to another host describes the wrong machine;
 *    storing it against the new one is the failure the design names.
 * 3. **Closing the panel stops everything.** There is no timer, no interval and no
 *    background re-probe; the only thing that starts a probe is a user action.
 *
 * ## Why detection is a separate step
 *
 * Running Linux commands on a BSD host produces errors that look like permission
 * problems. A fixed detection intent picks the command set; an unknown platform is
 * reported as `unsupported-platform`, never guessed.
 */

import type {
  InspectorProbeKind,
  ProbePlatform,
  ProbeResult,
} from './server-inspector'
import {
  METRIC_SOURCES,
  PROBE_TTL_MS,
  emptyMetrics,
  parseProbeOutput,
  platformFor,
} from './server-inspector'
import {
  classifyFailure,
  errorText,
  isCancelledError,
  type ProbeFailure,
} from './inspector-failure'

/** What one probe attempt produced, including why it produced nothing. */
export type InspectorOutcome = { ok: true; result: ProbeResult } | ProbeFailure
/** The slice of the exec command this module needs, injected so it is testable. */
export interface InspectorExecResult {
  stdout: string
  stderr: string
  exitCode: number | null
  /** The fixed command Rust actually ran, shown as provenance. */
  command: string
}

export interface InspectorExec {
  exec(
    sessionId: string,
    requestId: string,
    probeKind: InspectorProbeKind,
    timeoutMs: number,
  ): Promise<InspectorExecResult>
  /**
   * Stop the exec belonging to this request, if it is still in flight.
   *
   * Optional because the interface is also satisfied by test doubles that never
   * block. A transport without it still works — the probe keeps its own timeout —
   * it just cannot stop early.
   */
  cancel?(requestId: string): Promise<void>
}

export interface ProbeOptions {
  hostId: string
  sessionId: string
  /** One id per refresh, so cancellation can target exactly this probe. */
  requestId: string
  /** Injected clock, so a test can assert `observedAt` without waiting. */
  now?: () => number
  /** How long the platform detection gets before the probe is abandoned. */
  detectTimeoutMs?: number
  /** How long the probe itself gets. */
  probeTimeoutMs?: number
}

const DEFAULT_DETECT_TIMEOUT_MS = 4_000
const DEFAULT_PROBE_TIMEOUT_MS = 8_000

/**
 * Run one probe.
 *
 * Two exec calls: detection to pick the command set, then the probe itself. Two round
 * trips rather than one because running the wrong platform's commands is worse than an
 * extra hop — it produces errors that read like permission problems.
 */
export async function runInspectorProbe(
  exec: InspectorExec,
  options: ProbeOptions,
): Promise<InspectorOutcome> {
  const now = options.now ?? (() => Date.now())
  const detectTimeout = options.detectTimeoutMs ?? DEFAULT_DETECT_TIMEOUT_MS
  const probeTimeout = options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS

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
    // Windows OpenSSH often starts cmd.exe, where `uname` does not exist. The
    // fallback is a second fixed intent, not a shell `||` chain that PowerShell
    // 5.1 cannot parse.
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
      // Keep the original empty-answer diagnosis.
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
    const os = detectedOutput
    // An unknown OS is reported, not guessed at. Running Linux commands against a BSD
    // host produces errors that look like permission problems, and telling the user
    // the wrong thing is worse than telling them nothing.
    return {
      ok: false,
      reason: os ? 'unsupported-platform' : 'disconnected',
      message: os
        ? `The inspector has no probe for "${os}".`
        : 'The session did not answer.',
      platform: os || undefined,
    }
  }

  let probed: InspectorExecResult
  try {
    probed = await exec.exec(
      options.sessionId,
      options.requestId,
      platform,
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

  const { metrics, notes } = parseProbeOutput(probed.stdout, platform)
  const producedAnything = probed.stdout.trim().length > 0
  if (!producedAnything) {
    const classified = classifyFailure(probed.stderr, probed.exitCode)
    // `classifyFailure` always returns a failure branch, so the spread cannot produce
    // a success here; the explicit shape keeps the union honest for the compiler.
    return {
      ok: false,
      reason: classified.reason,
      message: classified.message,
      platform,
    }
  }

  return {
    ok: true,
    result: {
      hostId: options.hostId,
      sessionId: options.sessionId,
      platform,
      observedAt: now(),
      ttlMs: PROBE_TTL_MS,
      // Which commands produced this, so the user can see the method rather than
      // trusting a number with no provenance.
      source: [detected.command, probed.command],
      metricSources: METRIC_SOURCES[platform],
      // This version reads instantaneous counters; CPU utilisation would need two
      // samples over a window, so it stays null rather than being invented.
      samplingWindowMs: null,
      metrics: { ...emptyMetrics(), ...metrics },
      notes,
    },
  }
}
