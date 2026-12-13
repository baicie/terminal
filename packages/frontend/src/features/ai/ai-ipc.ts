/**
 * The renderer's side of the AI IPC boundary.
 *
 * ## What changed, and what it buys
 *
 * Before this module the dock held the API key: `getProfileSecret` read it from the
 * vault into JavaScript and handed it to a `fetch`. The design (§4) says the renderer
 * must never see a key, so the transport moved to Rust and this file is what is left
 * — `invoke`, a channel of events, and nothing secret.
 *
 * The request carries an approval snapshot (endpoint and model the user saw). It is
 * not an override: the backend re-reads the profile row, compares the snapshot to
 * that row, and builds the network request only from the row. Limits and the key
 * never cross this boundary.
 *
 * ## Why a missing command is a state, not a thrown error
 *
 * A build compiled without the `ai` feature has no `ai_generate` command at all. Tauri
 * rejects the invoke with a message about an unknown command. Reporting that as "AI
 * is not enabled in this build" is truthful and actionable; letting the rejection
 * surface as "error while invoking" is not.
 */

import { Channel, invoke } from '@tauri-apps/api/core'
import type { AiAction, AiFailure } from './ai-run-state'
import type { ApprovalDestination, ApprovedContext } from './context-review'

/** A profile as the backend reports it: public fields only. */
export interface AiProfilePublic {
  id: string
  provider: string
  endpoint: string
  modelId: string
  temperature: number | null
  maxOutputTokens: number
  timeoutMs: number
  streaming: boolean
  enabled: boolean
  /** Whether a key is stored — answered without reading it. */
  hasKey: boolean
}

/** One event from the backend transport. */
export type AiBackendEvent =
  | { type: 'reasoning'; reasoning: AppliedReasoning }
  | { type: 'chunk'; text: string }
  | { type: 'toolCall'; id: string; name: string }
  | { type: 'done' }
  | { type: 'failed'; failure: AiFailure }

export interface AppliedReasoning {
  requested: string
  applied: string
  adapterField: string | null
  budgetTokens: number | null
  fallback: string
}

/** What the backend says when a run ended. */
export interface AiGenerateOutcome {
  /** False when the run was refused before a socket opened. */
  sent: boolean
  failure?: AiFailure
}

/** The text the user approved, plus the digest they approved. */
export interface ApprovedContextForIpc {
  text: string
  /** The user's question, kept out of the delimited data block. */
  question: string
  contentSha256: string
  approved: boolean
  approvalVersion: number
  action: AiAction
  destination: ApprovalDestination
}

/** True when the running binary has no AI transport. */
export class AiUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AiUnavailableError'
  }
}

/**
 * Is this a rejection caused by the command not existing?
 *
 * Tauri's wording for an unknown command has varied across versions, so the check is
 * on the distinguishing substring rather than an exact sentence. A real failure from
 * our own handler never contains it: our messages are the `AiFailure` sentences.
 */
function isUnknownCommand(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error)
  return /not found|unknown command|not allowed|does not exist/i.test(text)
}

function toUnavailable(error: unknown): AiUnavailableError | null {
  if (error instanceof AiUnavailableError) return error
  if (!isUnknownCommand(error)) return null
  return new AiUnavailableError('AI is not enabled in this build of the app.')
}

/** Every configured profile, or `[]` when this build has no AI. */
export async function listProfiles(): Promise<AiProfilePublic[]> {
  try {
    return await invoke<AiProfilePublic[]>('ai_profiles_list')
  } catch (error) {
    const unavailable = toUnavailable(error)
    if (unavailable) return []
    throw error
  }
}

/** Is this build capable, and is a profile configured? */
export async function isAvailable(): Promise<boolean> {
  try {
    return await invoke<boolean>('ai_available')
  } catch (error) {
    if (toUnavailable(error)) return false
    throw error
  }
}

/**
 * Cancel one run.
 *
 * Returns whether the backend had a run under that id. A `false` for a run that has
 * already finished is a no-op, not a failure: the user's Cancel and the stream's last
 * chunk can cross.
 */
export async function cancelRun(requestId: string): Promise<boolean> {
  try {
    return await invoke<boolean>('ai_cancel', { requestId })
  } catch (error) {
    // A build without AI cannot have a run in flight, so "nothing to cancel" is the
    // honest answer rather than an error the dock has to render.
    if (toUnavailable(error)) return false
    throw error
  }
}

/**
 * What `generate` needs. The context names the destination the user approved, but
 * the backend still uses the stored row; limits and the key never travel here.
 */
export interface GenerateInput {
  requestId: string
  profileId: string
  action: AiAction
  context: ApprovedContextForIpc
  toolResult?: string
  /**
   * Set only when this turn may ask the host for a read-only resource read.
   * The backend still decides from the action and the host-injected scope.
   */
  resourceScope?: 'current-connection-readonly'
  /**
   * The host/tab/backend-session the user approved the run for.
   *
   * Frontend-only: `generate()` does not serialize this field. The tool turn
   * uses it to reject a Probe after a same-tab reconnect has replaced the
   * backend session.
   */
  hostBinding?: RunHostBinding
}

export interface RunHostBinding {
  hostId: string
  tabId: string
  /** `null` when the approved context had no live backend session. */
  backendSessionId: string | null
}

/**
 * Start one run. `onEvent` is called for every streamed chunk.
 *
 * The returned promise resolves when the run is over; chunks arrive through the
 * channel while it is in flight. A refusal resolves with `sent: false` rather than
 * rejecting — a refusal is a normal outcome the dock renders, not an exception.
 */
export async function generate(
  input: GenerateInput,
  onEvent: (event: AiBackendEvent) => void,
): Promise<AiGenerateOutcome> {
  const channel = new Channel<AiBackendEvent>()
  channel.onmessage = onEvent
  try {
    return await invoke<AiGenerateOutcome>('ai_generate', {
      request: {
        requestId: input.requestId,
        profileId: input.profileId,
        action: input.action,
        context: input.context,
        resourceScope: input.resourceScope,
        toolResult: input.toolResult,
      },
      onEvent: channel,
    })
  } catch (error) {
    const unavailable = toUnavailable(error)
    if (unavailable) {
      return {
        sent: false,
        failure: {
          kind: 'feature-disabled',
          message: unavailable.message,
        },
      }
    }
    throw error
  }
}

/** Build the context payload the backend expects, from an approved context. */
export function contextForIpc(context: ApprovedContext): ApprovedContextForIpc {
  if (!context.destination) {
    throw new Error('an approved context must name its destination')
  }
  if (!context.action) {
    throw new Error('an approved context must name its action')
  }
  return {
    text: context.text,
    // The digest covers `text`, which includes the question on the approval
    // payload; the backend compares it before splitting the two for the model.
    question: context.question ?? context.text,
    contentSha256: context.contentSha256,
    approved: context.approved,
    approvalVersion: context.approvalVersion,
    action: context.action,
    destination: { ...context.destination },
  }
}
