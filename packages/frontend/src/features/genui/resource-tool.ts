/**
 * The one tool a model may choose: a read-only server resource snapshot.
 *
 * The model returns a tool **name** and nothing else. The active SSH target, the
 * request id and the timeout are read here, at execution time. A tool call that
 * could name a host or a command would be an execution surface the design forbids,
 * and a call that used the tab active when the model started would answer about a
 * machine the user has already left.
 */

import { useAppStore } from '@/store/app'
import {
  formatBytes,
  formatUptime,
  ratioPercent,
  type ProbeResult,
} from '@/features/inspector/server-inspector'
import {
  runInspectorProbe,
  type InspectorExec,
  type InspectorOutcome,
} from '@/features/inspector/inspector-probe'
import { tauriInspectorExec } from '@/features/inspector/tauri-inspector-exec'
import { sessionIdForTab } from '@/features/terminal/services/terminal-session-ids'
import {
  digestResourceSnapshot,
  liveSurfaceId,
  publishLiveResource,
  readActiveResourceOwner,
  readLiveSurface,
  recordLiveTrace,
  type LiveSurfaceView,
  type RequestIdentity,
  type ResourceOwner,
} from './live-resource'
import type { ResourceTarget } from './server-resource'

/** Kept bounded so a hostile or broken probe cannot fill the context window. */
const MAX_TOOL_RESULT_BYTES = 4 * 1024

export type ResourceToolFailureCode =
  | 'cancelled'
  | 'stale-owner'
  | 'disconnected'
  | 'timeout'
  | 'probe-failed'
  | 'surface-unavailable'

export type ResourceToolResult =
  | {
      ok: true
      text: string
      snapshot: ProbeResult
      identity: RequestIdentity
      snapshotDigest: string
    }
  | {
      ok: false
      reason: string
      code: ResourceToolFailureCode
      retryable: boolean
    }

export interface ResourceToolInput {
  /** Provenance only: the host does not route on it. */
  toolCallId: string
  requestId: string
  /** The run-level correlation shared by provider, probe and surface. */
  correlationId: string
}

export interface LiveResourceToolDeps {
  readOwner(): ResourceOwner | null
  readSurface(surfaceId: string): LiveSurfaceView | null
  readTarget(): { hostId: string; sessionId: string; label: string } | null
  probe: typeof runInspectorProbe
  exec: InspectorExec
  digest(snapshot: ProbeResult): Promise<string>
  publish(
    identity: RequestIdentity,
    target: ResourceTarget,
    snapshot: ProbeResult,
    digest: string,
  ): boolean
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

const defaultDeps: LiveResourceToolDeps = {
  readOwner: readActiveResourceOwner,
  readSurface: readLiveSurface,
  readTarget: activeResourceTarget,
  probe: runInspectorProbe,
  exec: tauriInspectorExec,
  digest: digestResourceSnapshot,
  publish: publishLiveResource,
}

export function createLiveResourceTool(
  deps: LiveResourceToolDeps = defaultDeps,
): (input: ResourceToolInput) => Promise<ResourceToolResult> {
  return async input => {
    const owner = deps.readOwner()
    const activeTarget = deps.readTarget()
    if (!owner || !activeTarget) {
      return failure(
        'No SSH host is active, so there is no server to inspect.',
        'disconnected',
        false,
      )
    }
    const target: ResourceTarget = {
      hostId: activeTarget.hostId,
      sessionId: activeTarget.sessionId,
      hostLabel: activeTarget.label,
    }

    const surfaceId = liveSurfaceId(owner)
    const surface = deps.readSurface(surfaceId)
    if (!surface?.alive) {
      return failure(
        'The live resource surface is not available.',
        'surface-unavailable',
        true,
      )
    }

    const correlationId = input.correlationId
    const identityBase: RequestIdentity = {
      owner,
      requestId: input.requestId,
      correlationId,
      surfaceId,
      revision: surface.revision + 1,
      snapshotDigest: '',
    }
    recordLiveTrace({
      type: 'tool.bound_owner',
      correlationId,
      requestId: input.requestId,
      toolCallId: input.toolCallId,
      owner,
    })
    recordLiveTrace({
      type: 'ssh.probe.start',
      correlationId,
      requestId: input.requestId,
      surfaceId,
    })

    const outcome = await deps.probe(deps.exec, {
      hostId: owner.hostId,
      sessionId: owner.backendSessionId,
      requestId: 'tool:' + input.requestId,
    })
    if (!outcome.ok) {
      recordLiveTrace({
        type: 'ssh.probe.failed',
        correlationId,
        requestId: input.requestId,
        surfaceId,
        reason: outcome.reason,
      })
      return failure(
        outcome.message,
        codeForFailure(outcome.reason),
        outcome.reason !== 'unsupported-platform',
      )
    }

    const snapshotDigest = await deps.digest(outcome.result)
    const identity: RequestIdentity = { ...identityBase, snapshotDigest }
    recordLiveTrace({
      type: 'ssh.probe.result',
      correlationId,
      requestId: input.requestId,
      surfaceId,
      snapshotDigest,
      observedAt: outcome.result.observedAt,
    })

    if (!deps.publish(identity, target, outcome.result, snapshotDigest)) {
      return failure(
        'The active SSH session changed before the result could be shown.',
        'stale-owner',
        true,
      )
    }
    return {
      ok: true,
      text: serializeBoundedToolResult(outcome.result, target.hostLabel),
      snapshot: outcome.result,
      identity,
      snapshotDigest,
    }
  }
}

export const inspectActiveServerForTool = createLiveResourceTool()

if (import.meta.env.VITE_TERMINAL_GUI_E2E === '1') {
  ;(
    globalThis as {
      __terminalLiveResourceProbe?: (
        input: ResourceToolInput,
      ) => Promise<ResourceToolResult>
    }
  ).__terminalLiveResourceProbe = inspectActiveServerForTool
}

function failure(
  reason: string,
  code: ResourceToolFailureCode,
  retryable: boolean,
): ResourceToolResult {
  return { ok: false, reason, code, retryable }
}

function codeForFailure(
  reason: Extract<InspectorOutcome, { ok: false }>['reason'],
): ResourceToolFailureCode {
  if (reason === 'cancelled') return 'cancelled'
  if (reason === 'timeout') return 'timeout'
  if (reason === 'disconnected') return 'disconnected'
  return 'probe-failed'
}

function serializeBoundedToolResult(
  result: ProbeResult,
  label: string,
): string {
  const memory = ratioPercent(
    result.metrics.memoryUsedBytes,
    result.metrics.memoryTotalBytes,
  )
  const disk = ratioPercent(
    result.metrics.diskUsedBytes,
    result.metrics.diskTotalBytes,
  )
  const lines = [
    `host: ${label}`,
    `platform: ${result.platform ?? 'unknown'}`,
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
  return text
}
