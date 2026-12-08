import type {
  InspectorExec,
  InspectorOutcome,
} from '@/features/inspector/inspector-probe'
import type { ProbeResult } from '@/features/inspector/server-inspector'

export interface InspectorTarget {
  hostId: string
  sessionId: string
}

export type InspectorSnapshot = InspectorTarget

export type InspectorPhase = 'loading' | 'refreshing' | 'ready' | 'error'
export type InspectorFailure = Extract<
  InspectorOutcome,
  { ok: false }
>['reason']

export type InspectorOutcomeFor<T extends InspectorSnapshot> =
  | { ok: true; result: T }
  | Extract<InspectorOutcome, { ok: false }>

export type InspectorPublish<T extends InspectorSnapshot = ProbeResult> = (
  phase: InspectorPhase,
  lastSuccess: T | null,
  failure?: InspectorFailure,
) => void

export interface InspectorBinding {
  readonly refreshCurrentHost: () => Promise<void>
  readonly onAction: (input: unknown) => Promise<void>
  readonly dispose: () => void
}

export interface InspectorOwnerOptions {
  /** A click older than this is a replay, not a user intent. */
  actionMaxAgeMs?: number
  /** Tolerated clock skew for a renderer-generated timestamp. */
  actionFutureSkewMs?: number
  now?: () => number
}

type Probe<T extends InspectorSnapshot> = (
  exec: InspectorExec,
  options: { hostId: string; sessionId: string; requestId: string },
) => Promise<InspectorOutcomeFor<T>>

const noop = (): void => {}
const DEFAULT_ACTION_MAX_AGE_MS = 30_000
const DEFAULT_ACTION_FUTURE_SKEW_MS = 5_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

/**
 * One owner for a mounted resource card.
 *
 * Every refresh gets a request id. `origin/main` already uses that id for the
 * Inspector transport, so cancellation can target exactly the probe the card
 * started. A result is published only while the binding generation and the
 * active host/session both still match the captured target.
 */
export function createInspectorOwner<
  T extends InspectorSnapshot = ProbeResult,
>(
  bridge: InspectorExec,
  readActive: () => InspectorTarget | null,
  probe: Probe<T>,
  options: InspectorOwnerOptions = {},
) {
  let generation = 0
  let releaseCurrent: () => void = noop
  let nextRequest = 0
  const now = options.now ?? (() => Date.now())
  const maxAge = options.actionMaxAgeMs ?? DEFAULT_ACTION_MAX_AGE_MS
  const futureSkew = options.actionFutureSkewMs ?? DEFAULT_ACTION_FUTURE_SKEW_MS

  return function bind(
    target: InspectorTarget,
    surfaceId: string,
    publish: InspectorPublish<T>,
  ): InspectorBinding {
    releaseCurrent()
    const mine = ++generation
    let pending: Promise<void> | undefined
    /**
     * This owner's own last settlement, never another owner's.
     *
     * It used to be one counter shared by every binding, so a new host waited for
     * the previous host's probe before it could start — and by the time it ran,
     * `live()` no longer matched the target it captured, so the first probe of a
     * switch was always discarded. The user saw `loading → error` and had to press
     * Refresh again. Serialising *within* one owner is what makes repeated clicks
     * single-flight; serialising across owners only delays the new host.
     */
    let drained: Promise<void> = Promise.resolve()
    let currentRequest: string | null = null
    let last: T | null = null

    const live = (): boolean => {
      if (mine !== generation) return false
      const active = readActive()
      return (
        active !== null &&
        active.hostId === target.hostId &&
        active.sessionId === target.sessionId
      )
    }

    const accept = (outcome: InspectorOutcomeFor<T>): void => {
      if (!live()) return
      if (!outcome.ok) {
        publish('error', last, outcome.reason)
        return
      }
      if (
        outcome.result.hostId !== target.hostId ||
        outcome.result.sessionId !== target.sessionId
      ) {
        publish('error', last, 'failed')
        return
      }
      last = outcome.result
      publish('ready', last)
    }

    const refreshCurrentHost = (): Promise<void> => {
      if (!live()) return Promise.resolve()
      if (pending) return pending
      const requestId = `${surfaceId}-probe-${(nextRequest += 1)}`
      const job = drained
        .then(() => {
          if (!live()) return undefined
          currentRequest = requestId
          return probe(bridge, {
            hostId: target.hostId,
            sessionId: target.sessionId,
            requestId,
          }).then(accept, () => {
            if (live()) publish('error', last, 'failed')
          })
        })
        .finally(() => {
          if (currentRequest === requestId) currentRequest = null
          if (pending === job) pending = undefined
        })
      pending = job
      drained = job.then(noop, noop)
      publish(last === null ? 'loading' : 'refreshing', last)
      return job
    }

    const onAction = (input: unknown): Promise<void> => {
      if (
        !isRecord(input) ||
        input.version !== '1.0' ||
        !isRecord(input.action)
      ) {
        return Promise.resolve()
      }
      const action = input.action
      if (
        action.name !== 'refresh_inspector' ||
        action.surfaceId !== surfaceId ||
        action.sourceComponentId !== 'refresh' ||
        !isRecord(action.context) ||
        Object.keys(action.context).length !== 0 ||
        !isFreshActionTimestamp(action.timestamp, now(), maxAge, futureSkew)
      ) {
        return Promise.resolve()
      }
      if (!live()) return Promise.resolve()
      return refreshCurrentHost()
    }

    const dispose = (): void => {
      if (mine !== generation) return
      ++generation
      releaseCurrent = noop
      last = null
      const requestId = currentRequest
      currentRequest = null
      if (requestId && bridge.cancel) {
        const cancel = bridge.cancel(requestId).catch(noop)
        drained = Promise.all([drained, cancel]).then(noop)
      }
    }

    releaseCurrent = dispose
    if (last === null) publish('loading', null)
    return { refreshCurrentHost, onAction, dispose }
  }
}

function isFreshActionTimestamp(
  value: unknown,
  now: number,
  maxAgeMs: number,
  futureSkewMs: number,
): boolean {
  if (typeof value !== 'string') return false
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) return false
  const age = now - parsed
  return age <= maxAgeMs && age >= -futureSkewMs
}
