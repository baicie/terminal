/**
 * What gets sent to a model, and the proof that the user chose it.
 *
 * ## The rule this module enforces
 *
 * The design is unambiguous: a model may only see text the user **explicitly selected
 * and confirmed**. Never the scrollback, the clipboard, command history, environment
 * variables, private keys, vault entries or remote files. That is not a UI preference
 * — it is the difference between "an assistant" and "a process that exfiltrates
 * whatever it can reach".
 *
 * So the context is a value built here, and the request carries its digest. The
 * digest is what makes "the user approved this" checkable at the moment of sending:
 * if the text changed after approval, the digests differ and the send is refused.
 *
 * ## Why redaction is an edit list and not a regex pass
 *
 * The user sees a preview and may delete or replace parts of it. Recording those as
 * `{start, end, replacement}` edits means the preview the user approved is
 * reconstructible from the text plus the edits — so "what they saw" and "what is
 * about to be sent" cannot drift apart. A regex pass that rewrote the text silently
 * would leave the preview describing something else.
 */

import { createHashOf } from './content-hash'
import { canonicalEndpoint } from './endpoint-policy'
import type { AiAction } from './ai-run-state'

/** Bump when the approval payload changes; stale approvals must be reviewed again. */
export const APPROVAL_PROTOCOL_VERSION = 2 as const

/** What the user pointed at. */
export const CONTEXT_KINDS = ['selection', 'error', 'output'] as const

export type ContextKind = (typeof CONTEXT_KINDS)[number]

/** A single user-driven change to the selected text. */
export interface RedactionEdit {
  start: number
  end: number
  replacement: string
}

/** The exact destination the user saw when they approved the text. */
export interface ApprovalDestination {
  profileId: string
  endpoint: string
  modelId: string
}

/** An approved context, ready to send. */
export interface ApprovedContext {
  kind: ContextKind
  /** The approval names the action, not only the text. */
  action: AiAction | null
  /**
   * The question the user typed, separate from cited data.
   *
   * The backend uses this as the ordinary user message; `text` may contain
   * conversation history, measurements and terminal output that must stay in a
   * delimited data block. Kept in the approval so the digest covers the question
   * too.
   */
  question?: string
  hostId: string | null
  /** The tab that published the selection. Identifies *where*, not *what*. */
  sessionId: string | null
  /**
   * The backend session the text was read from, when it had one.
   *
   * This is the id that changes on an SSH reconnect. `sessionId` above is the tab id and
   * does not move, so a guard built on it alone calls a reconnect "the same session" —
   * the approval then outlives the session it was given for.
   *
   * `null` for a selection with no backend session (a local terminal, or a pane that
   * has not connected); those cannot be compared and are accepted, which is what the
   * guard did before.
   */
  backendSessionId?: string | null
  /** Bytes of `text` after redaction, in UTF-8. */
  bytes: number
  /** SHA-256 of `text` after redaction. Empty until the async seal completes. */
  contentSha256: string
  /** The approval payload version; a mismatch is refused rather than migrated. */
  approvalVersion: typeof APPROVAL_PROTOCOL_VERSION
  /** The profile/endpoint/model shown beside the approve button, or null before seal. */
  destination: ApprovalDestination | null
  /** What the preview shows — the same string the digest covers. */
  preview: string
  /** The text that will actually be sent. */
  text: string
  approved: boolean
  redactionEdits: RedactionEdit[]
}

/**
 * The hard ceiling on context size.
 *
 * A model request is not a way to move a scrollback out of the machine. 64 KiB is far
 * more than any explanation needs and far less than a real scrollback.
 */
export const MAX_CONTEXT_BYTES = 64 * 1024

export type ContextProblem =
  | { reason: 'empty' }
  | { reason: 'too-large'; bytes: number; limit: number }
  | { reason: 'invalid-edit'; detail: string }
  | { reason: 'digest-failed'; detail: string }

/** Apply redaction edits, rejecting overlaps and out-of-range spans. */
export function applyRedactions(
  text: string,
  edits: readonly RedactionEdit[],
): { ok: true; text: string } | { ok: false; detail: string } {
  if (edits.length === 0) return { ok: true, text }
  // Sort a copy: the caller's array is theirs, and editing it would make the
  // preview and the digest disagree depending on call order.
  const sorted = [...edits].sort((a, b) => a.start - b.start)
  let result = ''
  let cursor = 0
  for (const edit of sorted) {
    if (!Number.isInteger(edit.start) || !Number.isInteger(edit.end)) {
      return { ok: false, detail: 'an edit has non-integer offsets' }
    }
    if (edit.start < 0 || edit.end > text.length || edit.start > edit.end) {
      return { ok: false, detail: 'an edit is out of range' }
    }
    if (edit.start < cursor) {
      return { ok: false, detail: 'two edits overlap' }
    }
    result += text.slice(cursor, edit.start)
    result += edit.replacement
    cursor = edit.end
  }
  result += text.slice(cursor)
  return { ok: true, text: result }
}

/** UTF-8 byte length, without allocating a copy of a large string when avoidable. */
export function utf8Bytes(text: string): number {
  // TextEncoder is exact and available everywhere this runs.
  return new TextEncoder().encode(text).byteLength
}

/**
 * Build the context a request would carry.
 *
 * Returns the problem rather than throwing, because "the selection is too large" is
 * something the UI must show with a byte count, not an error the user has to
 * interpret.
 */
export function buildContext(input: {
  kind: ContextKind
  action?: AiAction
  hostId: string | null
  sessionId: string | null
  /**
   * The backend session the text was read from.
   *
   * Without this the approval is bound to the *tab* only, and a reconnect — same tab,
   * new session — leaves it looking valid. `contextMatchesSession` accepts a missing
   * value because a local terminal genuinely has none; that tolerance is exactly why
   * this has to be supplied wherever a real session exists, rather than defaulted.
   */
  backendSessionId?: string | null
  text: string
  /**
   * The current question, when the caller has one. Defaults to `text` for the
   * older single-block actions.
   */
  question?: string
  redactionEdits?: readonly RedactionEdit[]
  approved?: boolean
}):
  | { ok: true; context: ApprovedContext }
  | { ok: false; problem: ContextProblem } {
  const redacted = applyRedactions(input.text, input.redactionEdits ?? [])
  if (!redacted.ok) {
    return {
      ok: false,
      problem: { reason: 'invalid-edit', detail: redacted.detail },
    }
  }
  const text = redacted.text
  if (text.length === 0) {
    return { ok: false, problem: { reason: 'empty' } }
  }
  const bytes = utf8Bytes(text)
  if (bytes > MAX_CONTEXT_BYTES) {
    return {
      ok: false,
      problem: { reason: 'too-large', bytes, limit: MAX_CONTEXT_BYTES },
    }
  }
  return {
    ok: true,
    context: {
      kind: input.kind,
      action: input.action ?? null,
      question: input.question ?? text,
      hostId: input.hostId,
      sessionId: input.sessionId,
      backendSessionId: input.backendSessionId ?? null,
      bytes,
      contentSha256: '',
      approvalVersion: APPROVAL_PROTOCOL_VERSION,
      destination: null,
      preview: text,
      text,
      approved: input.approved ?? false,
      redactionEdits: [...(input.redactionEdits ?? [])],
    },
  }
}

/**
 * Has the context changed since it was approved?
 *
 * Checked immediately before a request is dispatched. An approval that survives a
 * text change is not an approval of what is actually sent.
 */
export async function contextStillApproved(
  context: ApprovedContext,
): Promise<boolean> {
  if (!context.approved) return false
  if (context.approvalVersion !== APPROVAL_PROTOCOL_VERSION) return false
  if (!/^[0-9a-f]{64}$/.test(context.contentSha256)) return false
  return (await createHashOf(context.text)) === context.contentSha256
}

/**
 * Does the approval still name the profile the user is looking at?
 *
 * The backend repeats this against the row it re-reads. This copy exists so the
 * renderer can refuse without a round trip when a profile was edited while the dock
 * stayed open.
 */
export function contextDestinationMatches(
  context: ApprovedContext,
  profile: { id: string; endpoint: string; modelId: string },
): boolean {
  if (!context.destination) return false
  if (context.destination.profileId !== profile.id) return false
  if (context.destination.modelId !== profile.modelId) return false
  const approved = canonicalEndpoint(context.destination.endpoint)
  const current = canonicalEndpoint(profile.endpoint)
  return approved !== null && approved === current
}

/**
 * Is this context bound to the session the user is looking at?
 *
 * The design's "old response must not land in a new Session" rule, applied on the
 * send side: a context captured on one host and approved on another is refused.
 */
export function contextMatchesSession(
  context: ApprovedContext,
  visibleSessionId: string | null,
  visibleBackendSessionId: string | null = null,
): boolean {
  if (context.sessionId === null) return true
  if (context.sessionId !== visibleSessionId) return false
  // The tab matched. Now the session: a reconnect keeps the tab and replaces the
  // backend session, so an approval captured before the drop must not survive it.
  //
  // Only compared when the context actually recorded one. A selection with no backend
  // session cannot be checked against a real one, and refusing it would break every
  // local-terminal case — where there is no remote host to be wrong about.
  if (
    context.backendSessionId === undefined ||
    context.backendSessionId === null
  ) {
    return true
  }
  return context.backendSessionId === visibleBackendSessionId
}
