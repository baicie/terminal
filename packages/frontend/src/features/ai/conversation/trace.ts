import type { LiveTraceEvent } from '@/features/genui/live-trace'
import type { ConversationTurn, ToolStep } from './types'

export function tracePatch(
  turn: ConversationTurn,
  event: LiveTraceEvent,
  hostLabel: string | null,
): Partial<ConversationTurn> | null {
  const at = Date.parse(eventAt(event)) || Date.now()
  if (event.type === 'provider.tool_call') {
    return {
      tool: {
        id: event.toolCallId,
        name: event.name,
        correlationId: event.correlationId,
        startedAt: at,
        status: 'requested',
        hostLabel,
        summary: '',
      },
      status: 'reading',
    }
  }
  if (!turn.tool) return null
  if (event.type === 'ssh.probe.start') {
    return { tool: { ...turn.tool, status: 'running' } }
  }
  if (event.type === 'ssh.probe.failed') {
    return {
      tool: {
        ...turn.tool,
        status: 'failed',
        finishedAt: at,
        summary: event.reason ?? 'probe failed',
      },
    }
  }
  if (event.type === 'surface.commit') {
    return {
      tool: {
        ...turn.tool,
        // A rejected commit returns `schemaValid: false`; calling that a success
        // tells the user the card updated when the renderer refused the snapshot.
        status: event.schemaValid ? 'succeeded' : 'failed',
        finishedAt: at,
        summary: event.schemaValid
          ? event.snapshotDigest.slice(0, 12)
          : 'The card rejected this snapshot.',
      },
    }
  }
  return null
}

export function traceMatches(
  turn: ConversationTurn,
  event: LiveTraceEvent,
): boolean {
  return (
    ('requestId' in event && event.requestId === turn.runId) ||
    (event.type === 'surface.commit' &&
      event.correlationId === turn.tool?.correlationId)
  )
}

export function traceIsCommit(event: LiveTraceEvent): boolean {
  return event.type === 'surface.commit'
}

function eventAt(event: LiveTraceEvent): string {
  return (
    (event as LiveTraceEvent & { at?: string }).at ?? new Date().toISOString()
  )
}

export type { ToolStep }
