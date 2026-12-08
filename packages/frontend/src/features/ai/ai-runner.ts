/**
 * Running one AI request: the glue between the contracts.
 *
 * ## Where the request actually goes now
 *
 * It goes to Rust. This class keeps the checks that are about the *user's intent* —
 * a context they approved, a text that has not changed since, a session they have not
 * left, one run at a time — and hands the approved text across the IPC boundary.
 * Everything that touches the network or the key (endpoint validation against the
 * stored row, the vault read, the HTTP request, the SSE parse, the timeout) is on the
 * other side, in `src-tauri/src/ai/`.
 *
 * The pre-flight checks here are not the security boundary and are not presented as
 * one: the backend repeats every one of them on the values it re-reads from the
 * profile row. What they buy is a refusal that names the one thing the user has to do
 * ("review the text again") without a round trip.
 *
 * ## What it never does
 *
 * Write to a terminal. A `draft-command` result is text. And: hold an API key. There
 * is no `readKey` in the dependencies any more — the caller cannot supply one, which
 * is a stronger guarantee than a comment saying not to.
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
  type ApprovedContext,
} from './context-review'
import {
  checkEndpoint,
  profileProblem,
  type ModelProfilePublic,
} from './model-profile'
import { RunIdIssuer } from './run-id-issuer'
import { contextForIpc, type AiBackendEvent } from './ai-ipc'
import { generateWithToolTurn, hostBindingFor } from './ai-runner-tool'
import type { AiAction, AiRuntimeDeps } from './ai-runtime-deps'

export type { AiRuntimeDeps } from './ai-runtime-deps'

export type { StartRefusal } from './ai-runner-refusal'
export { failureForRefusal } from './ai-runner-refusal'

export type StartResult =
  | { ok: true; runId: string }
  | { ok: false; refusal: StartRefusal; message: string }

/**
 * The orchestrator.
 *
 * Holds no state of its own beyond the current run: the reducer owns it, and this
 * class exists to sequence the checks and translate backend events into reducer
 * events.
 */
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
  async start(input: {
    action: AiAction
    profile: ModelProfilePublic
    context: ApprovedContext
  }): Promise<StartResult> {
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
    this.currentRunId = runId
    const controller = new AbortController()
    this.abortController = controller
    this.transition({
      type: 'prepare',
      runId,
      action: input.action,
      sessionId: input.context.sessionId,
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
    if (!this.state.runId) return
    this.abortController?.abort()
    void this.deps.cancel(this.state.runId).catch(() => undefined)
    this.transition({ type: 'cancel', runId: this.state.runId })
  }

  /** Tell the runner the visible session changed, so a result can be marked stale. */
  sessionChanged(visibleSessionId: string | null): void {
    if (this.state.status === 'idle' || this.state.sessionId === visibleSessionId) {
      this.transition({ type: 'session-changed', visibleSessionId })
      return
    }
    const runId = this.state.runId
    this.abortController?.abort()
    void this.deps.cancel(runId).catch(() => undefined)
    if (isRunning(this.state)) this.transition({ type: 'cancel', runId })
    this.transition({ type: 'session-changed', visibleSessionId })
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
      if (
        !outcome.sent &&
        outcome.failure !== undefined &&
        this.state.runId === runId
      ) {
        const status = this.state.status
        if (
          status === 'running' ||
          status === 'streaming' ||
          status === 'cancelling'
        ) {
          this.transition({ type: 'fail', runId, failure: outcome.failure })
        }
      }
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
    const failure: AiFailure = event.failure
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
}
