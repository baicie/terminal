/**
 * Pumps one AI request from approved input to backend events.
 *
 * Pre-flight refusals are courtesies, not the security boundary: Rust re-reads the
 * profile and repeats every check. It never writes to a terminal and never holds a key.
 */

import {
  canStartRun,
  idleRun,
  isRunning,
  reduceRun,
  type AiFailure,
  type AiRun,
} from './ai-run-state'
import { REFUSAL_MESSAGES, type StartRefusal } from './ai-runner-refusal'
import {
  contextDestinationMatches,
  contextMatchesSession,
  contextStillApproved,
} from './context-review'
import { checkEndpoint, profileProblem } from './model-profile'
import { RunIdIssuer } from './run-id-issuer'
import { contextForIpc, type AiBackendEvent } from './ai-ipc'
import { generateWithToolTurn, hostBindingFor } from './ai-runner-tool'
import { planSessionChange } from './ai-runner-session'
import type { AiRuntimeDeps } from './ai-runtime-deps'
import type { StartInput } from './ai-start-input'

export type { AiRuntimeDeps } from './ai-runtime-deps'
export type { StartInput } from './ai-start-input'

export type { StartRefusal } from './ai-runner-refusal'
export { failureForRefusal } from './ai-runner-refusal'

export type StartResult =
  | { ok: true; runId: string }
  | { ok: false; refusal: StartRefusal; message: string }

/** Sequences pre-flight checks and translates backend events into reducer events. */
export class AiRunner {
  private state: AiRun = idleRun()
  private currentRunId: string | null = null
  private abortController: AbortController | null = null
  /** Unique request ids; see `run-id-issuer.ts` for why the caller's are not enough. */
  private readonly runIds = new RunIdIssuer()
  private readonly listeners = new Set<(state: AiRun) => void>()

  constructor(private readonly deps: AiRuntimeDeps) {}

  current(): AiRun {
    return this.state
  }

  /**
   * Subscribe to state changes.
   *
   * A component needs to re-render when a chunk arrives, and polling would either lag
   * or make the dock re-render on a timer for no reason. Returns an unsubscribe;
   * `deps.onState` remains the app-level hook, so both see every transition.
   */
  subscribe(listener: (state: AiRun) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * Start a run.
   *
   * All the refusals happen before the IPC call, and each names the one thing the
   * user has to do — "review the text again" is actionable; "the request failed" is
   * not. The backend re-checks the same rules against the stored profile, so a
   * refusal here is a courtesy, never the guarantee.
   */
  async start(input: StartInput): Promise<StartResult> {
    if (input.signal?.aborted) return this.refuse('cancelled')
    if (!canStartRun(this.state)) {
      return this.refuse('run-in-progress')
    }
    const problem = profileProblem(input.profile)
    if (problem) return this.refuse('profile-unusable', problem)
    if (!input.context.approved) return this.refuse('context-not-approved')
    if (input.context.action !== input.action) {
      return this.refuse('action-changed')
    }
    if (!contextDestinationMatches(input.context, input.profile)) {
      return this.refuse('destination-changed')
    }
    if (!(await contextStillApproved(input.context))) {
      return this.refuse('context-changed')
    }
    if (input.signal?.aborted) return this.refuse('cancelled')
    if (
      !contextMatchesSession(
        input.context,
        this.deps.visibleSessionId(),
        this.deps.visibleBackendSessionId?.() ?? null,
      )
    ) {
      return this.refuse('session-changed')
    }
    // The endpoint was validated when the profile was saved, but re-checking here is
    // what keeps a profile edited in another window from becoming a cleartext send.
    if (!checkEndpoint(input.profile.endpoint).ok) {
      return this.refuse('profile-unusable', 'That endpoint is not allowed.')
    }

    const runId = this.runIds.next(this.deps.nextRunId())
    if (input.signal?.aborted) return this.refuse('cancelled')
    this.currentRunId = runId
    const controller = new AbortController()
    this.abortController = controller
    this.transition({
      type: 'prepare',
      runId,
      action: input.action,
      sessionId: input.context.sessionId,
      backendSessionId: input.context.backendSessionId ?? null,
      hostId: input.context.hostId,
    })
    const ipcContext = contextForIpc(input.context)
    this.transition({ type: 'start', runId })
    const hostBinding = hostBindingFor(input.context)
    void this.pump(
      runId,
      {
        requestId: runId,
        profileId: input.profile.id,
        action: input.action,
        context: ipcContext,
        ...(hostBinding ? { hostBinding } : {}),
      },
      controller.signal,
    )
    return { ok: true, runId }
  }

  /** Cancel the current run. Idempotent, and a no-op when nothing is running. */
  cancel(): void {
    this.cancelRun(this.state.runId)
  }

  /** A reconnect keeps the tab but replaces the backend session; compare both. */
  sessionChanged(
    visibleSessionId: string | null,
    visibleBackendSessionId: string | null = null,
  ): void {
    const plan = planSessionChange(
      this.state,
      visibleSessionId,
      visibleBackendSessionId,
    )
    if (plan.cancel) {
      this.cancelRun(this.state.runId)
    }
    this.transition(plan.event)
  }
  /** Clear the current run. */
  reset(): void {
    this.abortController?.abort()
    this.abortController = null
    this.transition({ type: 'reset' })
  }

  private async pump(
    runId: string,
    request: Parameters<AiRuntimeDeps['generate']>[0],
    signal: AbortSignal,
  ): Promise<void> {
    try {
      const { outcome } = await generateWithToolTurn(
        request,
        this.deps.generate,
        this.deps.runResourceTool,
        {
          apply: event => this.applyBackendEvent(runId, event),
          start: () => this.transition({ type: 'start', runId }),
          live: () =>
            this.state.runId === runId &&
            isRunning(this.state) &&
            this.state.status !== 'cancelling',
          fail: failure => {
            if (this.state.runId === runId) {
              this.transition({ type: 'fail', runId, failure })
            }
          },
        },
        signal,
      )
      this.failRefusedOutcome(runId, outcome)
    } catch (error) {
      if (this.state.runId === runId) {
        this.transition({
          type: 'fail',
          runId,
          failure: {
            kind: 'bad-response',
            message: error instanceof Error ? error.message : String(error),
          },
        })
      }
    } finally {
      if (this.state.runId === runId && this.state.status === 'cancelling') {
        this.transition({ type: 'cancelled', runId })
      }
      if (this.currentRunId === runId) this.currentRunId = null
      if (this.abortController?.signal === signal) {
        this.abortController = null
      }
    }
  }

  /** Translate one backend event into a reducer event. */
  private applyBackendEvent(runId: string, event: AiBackendEvent): void {
    if (event.type === 'reasoning') {
      this.transition({ type: 'reasoning', runId, reasoning: event.reasoning })
      return
    }
    if (event.type === 'chunk') {
      this.transition({ type: 'chunk', runId, text: event.text })
      return
    }
    if (event.type === 'done') {
      this.transition({ type: 'complete', runId })
      return
    }
    if (event.type === 'toolCall') {
      // Routed by `generateWithToolTurn`; never a reducer event.
      return
    }
    this.applyFailure(runId, event.failure)
  }

  private applyFailure(runId: string, failure: AiFailure): void {
    if (failure.kind === 'cancelled') {
      // The reducer only accepts the acknowledgement from `cancelling` — a rule that
      // exists so "cancelled" is never shown while chunks may still arrive. The
      // backend can be the one that ends the run though (its own cancel flag, or a
      // stop request from another surface), so record the cancel first rather than
      // dropping the event and leaving the dock streaming forever.
      if (this.state.runId === runId && this.state.status !== 'cancelling') {
        this.transition({ type: 'cancel', runId })
      }
      this.transition({ type: 'cancelled', runId })
    } else {
      this.transition({ type: 'fail', runId, failure })
    }
  }

  private transition(event: Parameters<typeof reduceRun>[1]): void {
    const next = reduceRun(this.state, event)
    if (next === this.state) return
    this.state = next
    this.deps.onState(next)
    for (const listener of this.listeners) {
      try {
        listener(next)
      } catch {
        // Ignored deliberately.
      }
    }
  }

  private refuse(refusal: StartRefusal, message?: string): StartResult {
    return { ok: false, refusal, message: message ?? REFUSAL_MESSAGES[refusal] }
  }

  private cancelRun(runId: string): void {
    if (!runId) return
    this.abortController?.abort()
    void this.deps.cancel(runId).catch(() => undefined)
    this.transition({ type: 'cancel', runId })
  }

  private failRefusedOutcome(
    runId: string,
    outcome: { sent: boolean; failure?: AiFailure },
  ): void {
    if (
      !outcome.sent &&
      outcome.failure !== undefined &&
      this.state.runId === runId &&
      (this.state.status === 'running' ||
        this.state.status === 'streaming' ||
        this.state.status === 'cancelling')
    ) {
      this.transition({ type: 'fail', runId, failure: outcome.failure })
    }
  }
}
