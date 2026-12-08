/**
 * The Inspector's typed exec bridge.
 *
 * The renderer sends a `probeKind` from a fixed union; Rust resolves it to a
 * compile-time command allowlist. There is no arbitrary command parameter and no
 * renderer-chosen exec id on this path.
 *
 * Cancellation is keyed by the request that started the probe, not by a global
 * "last exec". That matters when the user switches hosts while a probe is in
 * flight: the old request is cancelled, and the new request cannot be cancelled
 * by the old panel's cleanup.
 */

import { invoke } from '@tauri-apps/api/core'

import type { InspectorExec, InspectorExecResult } from './inspector-probe'
import type { InspectorProbeKind } from './server-inspector'

interface InspectorExecDto {
  stdout: string
  stderr: string
  exitCode: number | null
  command: string
  truncated?: boolean
}

/**
 * Requests cancelled before their next exec starts.
 *
 * A probe is two execs (detect, then read). If cancellation lands between them,
 * the first `inspector_exec_cancel` has nothing to stop, but the second exec
 * must not start. This set closes that gap. It is bounded so a panel closed long
 * after its probe finished cannot accumulate ids for the process lifetime.
 */
const cancelledRequests = new Set<string>()
const MAX_CANCELLED_REQUESTS = 128

function rememberCancelled(requestId: string): void {
  cancelledRequests.add(requestId)
  while (cancelledRequests.size > MAX_CANCELLED_REQUESTS) {
    const oldest = cancelledRequests.values().next().value
    if (oldest === undefined) break
    cancelledRequests.delete(oldest)
  }
}

function consumeCancelled(requestId: string): boolean {
  const cancelled = cancelledRequests.has(requestId)
  cancelledRequests.delete(requestId)
  return cancelled
}

export const tauriInspectorExec: InspectorExec = {
  async cancel(requestId) {
    rememberCancelled(requestId)
    try {
      await invoke('inspector_exec_cancel', { requestId })
    } catch {
      // Cancellation is best effort. The Rust-side exec still has its own
      // deadline, so a failed cancel degrades to a bounded wait, not a hang.
    }
  },

  async exec(
    sessionId: string,
    requestId: string,
    probeKind: InspectorProbeKind,
    timeoutMs: number,
  ): Promise<InspectorExecResult> {
    if (consumeCancelled(requestId)) {
      throw new Error('inspector probe cancelled')
    }
    const result = await invoke<InspectorExecDto>('inspector_exec', {
      sessionId,
      requestId,
      probeKind,
      timeoutMs,
    })
    return {
      stdout: result.stdout ?? '',
      stderr: result.stderr ?? '',
      exitCode: result.exitCode ?? null,
      command: result.command ?? '',
      ...(result.truncated === true ? { truncated: true } : {}),
    }
  },
}
