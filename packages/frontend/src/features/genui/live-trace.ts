import type { ResourceOwner } from './live-resource'

export type LiveTraceEvent =
  | {
      type: 'provider.tool_call'
      correlationId: string
      requestId: string
      toolCallId: string
      name: string
    }
  | {
      type: 'tool.bound_owner'
      correlationId: string
      requestId: string
      toolCallId: string
      owner: ResourceOwner
    }
  | {
      type: 'ssh.probe.start' | 'ssh.probe.result' | 'ssh.probe.failed'
      correlationId: string
      requestId: string
      surfaceId: string
      snapshotDigest?: string
      observedAt?: number
      reason?: string
    }
  | {
      type: 'surface.commit'
      correlationId: string
      surfaceId: string
      revision: number
      snapshotDigest: string
      schemaValid: boolean
    }
  | {
      type: 'action.refresh'
      correlationId: string
      surfaceId: string
      requestId: string
    }
  | {
      type: 'result.dropped' | 'dispose'
      correlationId: string
      requestId?: string
      surfaceId?: string
      reason?: string
    }

const nodeTrace: LiveTraceEvent[] = []
const listeners = new Set<() => void>()

export function recordLiveTrace(event: LiveTraceEvent): void {
  const events = traceEvents()
  events.push({
    ...event,
    at: new Date().toISOString(),
  } as unknown as LiveTraceEvent)
  if (events.length > 200) events.shift()
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      // A display subscriber must not stop tracing.
    }
  }
}

export function getLiveTrace(): readonly LiveTraceEvent[] {
  return traceEvents()
}

export function subscribeLiveTrace(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function resetLiveTraceForTests(): void {
  traceEvents().length = 0
}

function traceEvents(): LiveTraceEvent[] {
  if (typeof window === 'undefined') return nodeTrace
  const holder = window as Window & {
    __zeusLiveGenUiTrace?: LiveTraceEvent[]
  }
  if (!Array.isArray(holder.__zeusLiveGenUiTrace)) {
    holder.__zeusLiveGenUiTrace = []
  }
  return holder.__zeusLiveGenUiTrace
}
