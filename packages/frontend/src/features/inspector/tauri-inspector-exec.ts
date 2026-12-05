/**
 * The Inspector's exec bridge.
 *
 * A thin adapter over `session_exec`, which opens a **separate exec channel** — that
 * is what keeps probe bytes out of the interactive shell and off the OUTPUT ACK path.
 *
 * It exists as its own module so `ServerInspector` takes an `InspectorExec` and has no
 * Tauri dependency: the panel is then testable without an app host, and swapping the
 * transport later is one file.
 */

import { invoke } from '@tauri-apps/api/core'
import type { InspectorExec } from './inspector-probe'

let lastExecId: string | null = null
/**
 * Every exec this adapter started and has not yet finished.
 *
 * `cancelLast` alone is not enough once two consumers share the bridge: the SFTP/AI
 * dock's GenUI card and the Inspector can be open in the same WebView, and a cancel
 * aimed at one probe must not reach the other's last-started request. The owner asks
 * for the id it created (`cancel(execId)`); `cancelLast` remains for the existing
 * single-owner callers.
 */
const activeExecIds = new Set<string>()

interface ExecResultDto {
  stdout: string
  stderr: string
  exitCode: number | null
  exit_code?: number | null
}

/**
 * Ids handed out for in-flight execs, so a close can stop one.
 *
 * ## Why the id is generated here rather than by Rust
 *
 * Cancelling is a second IPC call that has to arrive **while the first is still
 * blocked**. If Rust minted the id and returned it, the caller would only learn it
 * after the probe finished — which is precisely the moment it is no longer useful.
 *
 * The client knows the id before it makes the call, so the cancellation can race the
 * probe instead of following it.
 */
let nextExecId = 0

export const tauriInspectorExec: InspectorExec = {
  /**
   * Stop the last exec this adapter started.
   *
   * Called when the panel closes or the host changes. It stops **that exec only**: the
   * session, its interactive shell and its OUTPUT ACK accounting are untouched, which
   * is the whole reason `session_exec` opens a separate channel.
   *
   * `session_exec_cancel` answers `false` when the exec already finished — the caller
   * is racing the probe's natural completion, and that race is normal, not an error.
   */
  async cancelLast() {
    const execId = lastExecId
    if (execId === null) return
    lastExecId = null
    activeExecIds.delete(execId)
    try {
      await invoke('session_exec_cancel', { execId })
    } catch {
      // A cancelled exec is a best-effort action. The probe's own timeout still bounds
      // it, so a failed cancel degrades to the old behaviour rather than to a hang.
    }
  },

  async cancel(execId) {
    if (!activeExecIds.delete(execId)) return
    if (lastExecId === execId) {
      // `lastExecId` is a legacy fallback for callers without request
      // identities. Once a request is cancelled by id it must not remain the
      // target of a later `cancelLast`: the next uncancelled request owns it.
      lastExecId = null
    }
    try {
      await invoke('session_exec_cancel', { execId })
    } catch {
      // Best-effort; the probe timeout still bounds it.
    }
  },

  async exec(sessionId, command, timeoutMs, identity) {
    nextExecId += 1
    const execId = identity?.id ?? `inspector-exec-${nextExecId}`
    lastExecId = execId
    activeExecIds.add(execId)
    try {
      const result = await invoke<ExecResultDto>('session_exec', {
        sessionId,
        command,
        timeoutMs,
        execId,
      })
      return {
        stdout: result.stdout ?? '',
        stderr: result.stderr ?? '',
        // The Rust DTO uses `exitCode`; tolerate `exit_code` so a rename on one side
        // does not silently report every probe as a failure.
        exitCode: result.exitCode ?? result.exit_code ?? null,
      }
    } finally {
      // A rejected invoke is the path that used to leak: the id stayed in the
      // activity set and remained the module-level "last" exec. A later
      // `cancelLast` then addressed a request that no longer existed while the
      // set grew for the life of the WebView.
      activeExecIds.delete(execId)
      if (lastExecId === execId) lastExecId = null
    }
  },
}

/** Test-only: the exec ids this adapter still believes are in flight. */
export function __activeInspectorExecIdsForTests(): string[] {
  return [...activeExecIds]
}
