/** What the orchestration needs from the app, injected so it is testable. */

import type { AiAction, AiRun } from './ai-run-state'
import type { AiBackendEvent, AiGenerateOutcome, GenerateInput } from './ai-ipc'
import type { ToolExecutionResult } from './ai-runner-tool'

export interface AiRuntimeDeps {
  /** Send one request to the backend and stream its events. */
  generate(
    input: GenerateInput,
    onEvent: (event: AiBackendEvent) => void,
  ): Promise<AiGenerateOutcome>
  /**
   * Run the one registered read-only tool. The host owns the active session; the
   * model never names one. Absent means the dock runs the plain text path.
   */
  runResourceTool?(input: {
    toolCallId: string
    requestId: string
    correlationId: string
    signal?: AbortSignal
  }): Promise<ToolExecutionResult>
  /** Ask the backend to cancel one run. */
  cancel(requestId: string): Promise<unknown>
  /** The session the user can see, for the approval check. */
  visibleSessionId(): string | null
  /** The backend session behind the visible tab, when it has one. */
  visibleBackendSessionId?(): string | null
  /** Called with each new state so a component can render it. */
  onState(state: AiRun): void
  /** Monotonic ids, injected so tests are deterministic. */
  nextRunId(): string
}

export type { AiAction }
