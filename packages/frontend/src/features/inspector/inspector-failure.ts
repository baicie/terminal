/**
 * Failure shapes shared by the Inspector transport and coordinator.
 *
 * Kept out of `inspector-probe.ts` so the probe coordinator stays under the
 * project's source-size limit and the classification rules are independently
 * testable.
 */

export type ProbeFailureReason =
  | 'unsupported-platform'
  | 'disconnected'
  | 'timeout'
  | 'denied'
  | 'failed'
  | 'cancelled'

export interface ProbeFailure {
  ok: false
  reason: ProbeFailureReason
  message: string
  /** Set when the platform was identified but the probe still produced nothing. */
  platform?: string
}

/**
 * Tauri rejects with a serialized error object for `SessionError` and with an
 * `Error` from a test double or a transport failure. Read both without assuming
 * one shape.
 */
export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  if (error && typeof error === 'object') {
    const record = error as { kind?: unknown; message?: unknown }
    const parts = [record.kind, record.message].filter(
      (part): part is string => typeof part === 'string' && part.length > 0,
    )
    if (parts.length > 0) return parts.join(': ')
  }
  return String(error)
}

/** Cancellation is a terminal state, not a timeout or a dead session. */
export function isCancelledError(error: unknown): boolean {
  return /exec_cancelled|cancel/i.test(errorText(error))
}

/** Classify an IPC/transport rejection without guessing from the probe output. */
export function classifyTransportError(
  error: unknown,
  platform?: string,
): ProbeFailure {
  if (isCancelledError(error)) {
    return {
      ok: false,
      reason: 'cancelled',
      message: errorText(error),
      ...(platform ? { platform } : {}),
    }
  }
  const text = errorText(error).toLowerCase()
  const disconnected =
    text.includes('disconnect') ||
    text.includes('not connected') ||
    text.includes('session closed') ||
    text.includes('connection closed') ||
    text.includes('connection reset') ||
    text.includes('reset by peer') ||
    text.includes('channel closed') ||
    text.includes('eof')
  const timeout =
    text.includes('timeout') ||
    text.includes('timed out') ||
    text.includes('deadline')
  return {
    ok: false,
    reason: disconnected ? 'disconnected' : timeout ? 'timeout' : 'failed',
    message: errorText(error),
    ...(platform ? { platform } : {}),
  }
}

/**
 * Recognise the failure shapes a probe actually produces.
 *
 * A missing `uname` is impossible on any Unix host, so a failure there means the
 * session is gone. A `Permission denied` from a probe command is the server
 * refusing, which the UI shows differently from a network drop.
 */
export function classifyFailure(
  stderr: string,
  exitCode: number | null,
): ProbeFailure {
  const text = stderr.toLowerCase()
  if (
    text.includes('permission denied') ||
    text.includes('operation not permitted')
  ) {
    return {
      ok: false,
      reason: 'denied',
      message: 'The server denied the probe commands for this account.',
    }
  }
  if (
    exitCode === 127 ||
    text.includes('command not found') ||
    text.includes('not found')
  ) {
    // Some tools are genuinely absent (`free` on a minimal image); that is a gap
    // in the data, not a failed probe, and the parser already reports it as nulls.
    // Only a *completely* empty result reaches here.
    return {
      ok: false,
      reason: 'failed',
      message: 'The probe commands are not available on this server.',
    }
  }
  return {
    ok: false,
    reason: 'failed',
    message: 'The probe did not produce output.',
  }
}
