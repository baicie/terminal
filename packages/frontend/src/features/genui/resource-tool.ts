/**
 * The one tool a model may choose: a read-only server resource snapshot.
 *
 * ## Why this lives in the host, not in the model
 *
 * The model returns a tool **name** and nothing else. The active SSH target, the
 * request id and the timeout are read here, at execution time. A tool call that
 * could name a host or a command would be an execution surface the design forbids,
 * and a call that used the tab that was active when the model started would answer
 * about a machine the user has already left.
 *
 * ## What it does not do
 *
 * No shell. It calls the same `runInspectorProbe` the Inspector panel uses, which
 * already dispatches to a fixed command per remote OS, and returns a bounded text
 * snapshot. The snapshot is data for the model; the numbers are never invented
 * here.
 */

import { useAppStore } from '@/store/app'
import {
  formatBytes,
  formatUptime,
  ratioPercent,
} from '@/features/inspector/server-inspector'
import { runInspectorProbe } from '@/features/inspector/inspector-probe'
import { tauriInspectorExec } from '@/features/inspector/tauri-inspector-exec'
import { sessionIdForTab } from '@/features/terminal/services/terminal-session-ids'

/** Kept bounded so a hostile or broken probe cannot fill the context window. */
const MAX_TOOL_RESULT_BYTES = 4 * 1024

export interface ResourceToolInput {
  /** Provenance only: the host does not route on it. */
  toolCallId: string
  requestId: string
}

export interface ResourceToolOutput {
  ok: true
  text: string
}

export interface ResourceToolRefusal {
  ok: false
  reason: string
}

/** The active SSH target, read at the moment the tool runs. */
export function activeResourceTarget(): {
  hostId: string
  sessionId: string
  label: string
} | null {
  const state = useAppStore.getState()
  const tab = state.tabs.find(item => item.id === state.activeTabId)
  if (!tab?.hostId) return null
  const sessionId = sessionIdForTab(tab.id)
  if (!sessionId) return null
  return { hostId: tab.hostId, sessionId, label: tab.label ?? tab.hostId }
}

/**
 * Run the read-only probe for the tool call.
 *
 * `requestId` is namespaced with `tool:` so a cancel aimed at the model run does
 * not collide with the Inspector's own request ids.
 */
export async function inspectActiveServerForTool(
  input: ResourceToolInput,
): Promise<ResourceToolOutput | ResourceToolRefusal> {
  const target = activeResourceTarget()
  if (!target) {
    return {
      ok: false,
      reason: 'No SSH host is active, so there is no server to inspect.',
    }
  }
  const outcome = await runInspectorProbe(tauriInspectorExec, {
    hostId: target.hostId,
    sessionId: target.sessionId,
    requestId: 'tool:' + input.requestId,
  })
  if (!outcome.ok) {
    return { ok: false, reason: outcome.message }
  }
  const { result } = outcome
  const memory = ratioPercent(
    result.metrics.memoryUsedBytes,
    result.metrics.memoryTotalBytes,
  )
  const disk = ratioPercent(
    result.metrics.diskUsedBytes,
    result.metrics.diskTotalBytes,
  )
  const lines = [
    `host: ${target.label}`,
    `platform: ${result.platform}`,
    `collectedAt: ${new Date(result.observedAt).toISOString()}`,
    `memory: ${
      memory === null
        ? 'unavailable'
        : `${memory}% (${formatBytes(result.metrics.memoryUsedBytes)} / ${formatBytes(
            result.metrics.memoryTotalBytes,
          )})`
    }`,
    `disk: ${
      disk === null
        ? 'unavailable'
        : `${disk}% (${formatBytes(result.metrics.diskUsedBytes)} / ${formatBytes(
            result.metrics.diskTotalBytes,
          )})`
    }`,
    `load: ${
      result.metrics.load1 === null
        ? 'unavailable'
        : [result.metrics.load1, result.metrics.load5, result.metrics.load15]
            .map(value => (value === null ? 'unavailable' : value.toFixed(2)))
            .join(' / ')
    }`,
    `uptime: ${formatUptime(result.metrics.uptimeSeconds)}`,
    `source: ${result.source.join(' | ')}`,
  ]
  let text = lines.join('\n')
  if (text.length > MAX_TOOL_RESULT_BYTES) {
    text = text.slice(0, MAX_TOOL_RESULT_BYTES) + '\n[truncated]'
  }
  return { ok: true, text }
}
