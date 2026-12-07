/**
 * The model-chosen tool turn: run the host tool, then ask again with its result.
 *
 * ## Why this is a separate unit
 *
 * `AiRunner` owns the run state and the refusal sequence. This owns exactly one
 * control-flow rule: a `toolCall` is not an answer, and the answer comes from a
 * second request that carries the host's result. Keeping it here makes the rule
 * testable in isolation and keeps the runner inside its source-size limit.
 *
 * ## The ordering the first version got wrong
 *
 * The second pass was started as a detached `void (async …)()` and the first pass
 * returned immediately. The runner then cleared its current run id while the tool
 * and the answer were still in flight, so the second pass's own "is this still my
 * run?" guard could fail and the answer was dropped. Every await here is sequenced:
 * the caller does not finish until both passes have.
 */

import type { AiFailure } from './ai-run-state'
import type { AiBackendEvent, AiGenerateOutcome, GenerateInput } from './ai-ipc'
import { recordLiveTrace } from '@/features/genui/live-resource'

/** The only name a backend may route; the runner re-checks it as defence in depth. */
export const RESOURCE_TOOL_NAME = 'inspect_server_resource'

export type ToolExecutionResult =
  | { ok: true; text: string }
  | { ok: false; reason: string }

export type ToolExecutor = (input: {
  toolCallId: string
  requestId: string
  correlationId: string
  signal?: AbortSignal
}) => Promise<ToolExecutionResult>

export interface ToolTurnHandlers {
  /** Apply one non-tool backend event to the reducer. */
  apply(event: AiBackendEvent): void
  /** The second pass begins; the state should leave any terminal state. */
  start(): void
  /** The run is still current and not cancelled. */
  live(): boolean
  fail(failure: AiFailure): void
}

export interface ToolTurnResult {
  /** True when the model chose the tool, so the first pass was not an answer. */
  delegated: boolean
  outcome: AiGenerateOutcome
}

/**
 * Generate once; if the model chose the registered tool, execute it and generate the
 * answer. A refusal of the first pass is returned unchanged for the caller to render.
 */
export async function generateWithToolTurn(
  request: GenerateInput,
  generate: (
    input: GenerateInput,
    onEvent: (event: AiBackendEvent) => void,
  ) => Promise<AiGenerateOutcome>,
  runTool: ToolExecutor | undefined,
  handlers: ToolTurnHandlers,
  signal?: AbortSignal,
): Promise<ToolTurnResult> {
  let delegated = false
  let secondPass: Promise<void> | undefined
  const correlationId = `live:${request.requestId}`
  const applySecondPass = (event: AiBackendEvent): void => {
    if (event.type === 'toolCall') {
      handlers.fail({
        kind: 'bad-response',
        message: 'The model requested a second tool turn.',
      })
      return
    }
    handlers.apply(event)
  }
  const outcome = await generate(request, event => {
    if (event.type !== 'toolCall') {
      handlers.apply(event)
      return
    }
    if (event.name !== RESOURCE_TOOL_NAME) {
      handlers.fail({
        kind: 'bad-response',
        message: 'The model selected an unsupported tool.',
      })
      return
    }
    if (
      request.action !== 'inspect-server-resource' ||
      request.toolResult !== undefined ||
      !runTool
    ) {
      handlers.fail({
        kind: 'bad-response',
        message: 'The model requested a tool on a turn that does not allow one.',
      })
      return
    }
    recordLiveTrace({
      type: 'provider.tool_call',
      correlationId,
      requestId: request.requestId,
      toolCallId: event.id,
      name: event.name,
    })
    delegated = true
    if (!runTool) return
    secondPass = runTool({
      toolCallId: event.id,
      requestId: request.requestId,
      correlationId,
      ...(signal ? { signal } : {}),
    }).then(async result => {
      if (!handlers.live() || signal?.aborted) return
      if (!result.ok) {
        handlers.fail({ kind: 'bad-response', message: result.reason })
        return
      }
      handlers.start()
      if (!handlers.live() || signal?.aborted) return
      const second = await generate(
        { ...request, toolResult: result.text },
        applySecondPass,
      )
      if (!second.sent && second.failure) handlers.fail(second.failure)
    })
  })
  // The first pass is a tool choice, never an answer; both passes are awaited.
  if (secondPass) await secondPass
  return { delegated, outcome }
}
