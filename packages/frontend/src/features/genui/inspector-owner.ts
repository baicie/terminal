import type {
  InspectorExec,
  InspectorOutcome,
} from '@/features/inspector/inspector-probe'
import type { ProbeResult } from '@/features/inspector/server-inspector'

export interface InspectorTarget {
  hostId: string
  sessionId: string
}

export type InspectorPhase = 'loading' | 'refreshing' | 'ready' | 'error'
export type InspectorFailure = Extract<
  InspectorOutcome,
  { ok: false }
>['reason']

export type InspectorPublish = (
  phase: InspectorPhase,
  lastSuccess: ProbeResult | null,
  failure?: InspectorFailure,
) => void

export interface InspectorBinding {
  readonly refreshCurrentHost: () => Promise<void>
  readonly onAction: (input: unknown) => Promise<void>
  readonly dispose: () => void
}

type Probe = (
  exec: InspectorExec,
  options: { hostId: string; sessionId: string },
) => Promise<InspectorOutcome>

const noop = (): void => {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

/**
 * One owner for a mounted resource card.
 *
 * The Tauri baseline bridge retains only the last exec id, so the owner keeps a
 * single in-flight probe and never starts a second one before the cancelled
 * request has settled. Every result is checked against the captured host,
 * backend session and generation before it can publish.
 */
export function createInspectorOwner(
  bridge: InspectorExec,
  readActive: () => InspectorTarget | null,
  probe: Probe,
) {
  let generation = 0
  let releaseCurrent: () => void = noop
  let drained: Promise<void> = Promise.resolve()
  let nextExecId = 0

  return function bind(
    target: InspectorTarget,
    surfaceId: string,
    publish: InspectorPublish,
  ): InspectorBinding {
    releaseCurrent()
    const mine = ++generation
    let pending: Promise<void> | undefined
    let executing = false
    let currentExecId: string | null = null
    let last: ProbeResult | null = null

    const live = (): boolean => {
      if (mine !== generation) return false
      const active = readActive()
      return (
        active !== null &&
        active.hostId === target.hostId &&
        active.sessionId === target.sessionId
      )
    }

    const guarded: InspectorExec = {
      exec(id, command, timeoutMs) {
        if (!live() || id !== target.sessionId) {
          return Promise.reject(new Error('inspector binding expired'))
        }
        const execId = `${surfaceId}-exec-${(nextExecId += 1)}`
        currentExecId = execId
        executing = true
        return bridge
          .exec(id, command, timeoutMs, { id: execId })
          .finally(() => {
            if (currentExecId === execId) currentExecId = null
            executing = false
          })
      },
    }

    const accept = (outcome: InspectorOutcome): void => {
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
      const job = drained
        .then(() => {
          if (!live()) return undefined
          return probe(guarded, {
            hostId: target.hostId,
            sessionId: target.sessionId,
          }).then(accept, () => {
            if (live()) publish('error', last, 'failed')
          })
        })
        .finally(() => {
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
        typeof action.timestamp !== 'string' ||
        !isRecord(action.context) ||
        Object.keys(action.context).length !== 0
      ) {
        return Promise.resolve()
      }
      return refreshCurrentHost()
    }

    const dispose = (): void => {
      if (mine !== generation) return
      ++generation
      releaseCurrent = noop
      last = null
      const execId = currentExecId
      currentExecId = null
      if (execId && bridge.cancel) {
        const cancel = bridge.cancel(execId).catch(noop)
        drained = Promise.all([drained, cancel]).then(noop)
      } else if (executing && bridge.cancelLast) {
        const cancel = bridge.cancelLast().catch(noop)
        drained = Promise.all([drained, cancel]).then(noop)
      }
    }

    releaseCurrent = dispose
    if (last === null) publish('loading', null)
    return { refreshCurrentHost, onAction, dispose }
  }
}
