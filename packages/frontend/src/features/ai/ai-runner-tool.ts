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
import type {
  AiBackendEvent,
  AiGenerateOutcome,
  GenerateInput,
  RunHostBinding,
} from './ai-ipc'
import type { ApprovedContext } from './context-review'
import { recordLiveTrace } from '@/features/genui/live-resource'

/** The only name a backend may route; the runner re-checks it as defence in depth. */
export const RESOURCE_TOOL_NAME = 'inspect_server_resource'

export type ToolExecutionFailureCode =
  | 'cancelled'
  | 'timeout'
  | 'disconnected'
  | 'stale-owner'
  | 'surface-unavailable'
  | 'probe-failed'

export type ToolExecutionResult =
  | { ok: true; text: string }
  | { ok: false; reason: string; code?: ToolExecutionFailureCode }

export type ToolExecutor = (input: {
  toolCallId: string
  requestId: string
  correlationId: string
  signal?: AbortSignal
  hostBinding?: RunHostBinding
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

export function hostBindingFor(
  context: ApprovedContext,
): RunHostBinding | undefined {
  if (!context.hostId || !context.sessionId) return undefined
  return {
    hostId: context.hostId,
    tabId: context.sessionId,
    backendSessionId: context.backendSessionId ?? null,
  }
}

/**
 * Resolve when the run is aborted, without leaving the deferred tool/provider
 * promise as an unhandled rejection.
 */
function raceAbort<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
): Promise<T | undefined> {
  if (!signal) return promise
  if (signal.aborted) return Promise.resolve(undefined)
  return new Promise<T | undefined>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener('abort', onAbort)
      resolve(undefined)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      value => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      error => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

/** Map a host-tool failure onto the failure vocabulary the dock renders. */
export function toolFailure(
  result: Extract<ToolExecutionResult, { ok: false }>,
): AiFailure {
  const kind: AiFailure['kind'] =
    result.code === 'cancelled'
      ? 'cancelled'
      : result.code === 'timeout'
        ? 'timeout'
        : result.code === 'disconnected'
          ? 'offline'
          : 'bad-response'
  return { kind, message: result.reason }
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
  const toolCalls: Array<{ id: string; name: string }> = []
  const acceptedToolCalls: Array<{ id: string; name: string }> = []
  const correlationId = `live:${request.requestId}`
  const applySecondPass = (event: AiBackendEvent): void => {
    if (signal?.aborted) return
    if (event.type === 'toolCall') {
      handlers.fail({
        kind: 'bad-response',
        message: 'The model requested a second tool turn.',
      })
      return
    }
    handlers.apply(event)
  }
  if (signal?.aborted) {
    return {
      delegated,
      outcome: { sent: false },
    }
  }
  const first = await raceAbort(
    generate(request, event => {
      if (signal?.aborted) return
      if (event.type !== 'toolCall') {
        /*
         * A provider may close the tool-call pass with `done`. That closes the
         * *first* pass, not the run: applying it would mark the run completed
         * while the SSH probe is still running, so the explanation pass would
         * have nowhere to land. Hold it until the pass is known to be plain text.
         */
        if (event.type === 'done') {
          // A completion sentinel closes the *first* pass. It must not complete
          // the run while a tool is still going to be executed.
          if (toolCalls.length === 0) handlers.apply(event)
        } else {
          handlers.apply(event)
        }
        return
      }
      toolCalls.push(event)
      if (toolCalls.length !== 1) {
        handlers.fail({
          kind: 'bad-response',
          message: 'The model returned more than one tool call.',
        })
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
          message:
            'The model requested a tool on a turn that does not allow one.',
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
      acceptedToolCalls.push(event)
    }),
    signal,
  )
  if (first === undefined || signal?.aborted) {
    return { delegated, outcome: { sent: false } }
  }
  const outcome = first
  if (outcome.failure && !signal?.aborted) {
    handlers.fail(outcome.failure)
    return { delegated, outcome }
  }
  if (
    !outcome.failure &&
    toolCalls.length === 0 &&
    handlers.live() &&
    !signal?.aborted
  ) {
    handlers.fail({
      kind: 'bad-response',
      message: 'The model pass ended without a result.',
    })
    return { delegated, outcome }
  }

  /*
   * Wait for the first pass to finish before running the tool.
   *
   * The previous version started the probe inside the stream callback. A provider
   * that emitted two tool calls in one response could therefore start two probes
   * before the second call was rejected. Buffering the single call makes duplicate
   * detection complete: no probe is started when the first pass was invalid.
   */
  if (
    toolCalls.length === 1 &&
    acceptedToolCalls.length === 1 &&
    acceptedToolCalls[0] !== undefined &&
    !outcome.failure &&
    handlers.live() &&
    !signal?.aborted &&
    runTool
  ) {
    const call = acceptedToolCalls[0]
    const result = await raceAbort(
      runTool({
        toolCallId: call.id,
        requestId: request.requestId,
        correlationId,
        ...(request.hostBinding ? { hostBinding: request.hostBinding } : {}),
        ...(signal ? { signal } : {}),
      }),
      signal,
    )
    if (result === undefined || signal?.aborted) {
      return { delegated, outcome }
    }
    if (handlers.live() && !signal?.aborted) {
      if (!result.ok) {
        handlers.fail(toolFailure(result))
      } else {
        handlers.start()
        if (handlers.live() && !signal?.aborted) {
          const second = await raceAbort(
            generate({ ...request, toolResult: result.text }, applySecondPass),
            signal,
          )
          if (second === undefined || signal?.aborted) {
            return { delegated, outcome }
          }
          if (second.failure && !signal?.aborted) {
            handlers.fail(second.failure)
          } else if (handlers.live() && !signal?.aborted) {
            handlers.fail({
              kind: 'bad-response',
              message: 'The explanation pass ended without a result.',
            })
          }
        }
      }
    }
  }
  return { delegated, outcome }
}
