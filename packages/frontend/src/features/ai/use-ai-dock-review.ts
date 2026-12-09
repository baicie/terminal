/**
 * The AI dock's review state machine.
 *
 * The dock view renders; this hook owns the draft the user is editing, the approval
 * snapshot built from it, and the guards that stop a stale approval or a double click
 * from becoming two requests. Keeping it out of the component lets the view stay
 * presentational and makes the transition rules reviewable in one place.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AiAction } from './ai-run-state'
import {
  buildContext,
  type ApprovedContext,
  type ApprovalDestination,
  type ContextKind,
} from './context-review'
import { createHashOf } from './content-hash'
import type { ModelProfilePublic } from './model-profile'
import type { AiRunner, StartResult } from './ai-runner'

/** Which context kind each action consumes. */
const ACTION_CONTEXT: Record<AiAction, ContextKind> = {
  chat: 'output',
  'explain-selection': 'selection',
  'explain-error': 'error',
  'summarize-output': 'output',
  'draft-command': 'selection',
  'inspect-server-resource': 'selection',
}

export interface AiDockReviewInput {
  runner: AiRunner
  selectedText: string | null
  sessionId: string | null
  backendSessionId?: string | null
  hostId: string | null
  action: AiAction
  profile: ModelProfilePublic | null
}

export function useAiDockReview({
  runner,
  selectedText,
  sessionId,
  backendSessionId = null,
  hostId,
  action,
  profile,
}: AiDockReviewInput) {
  const [draft, setDraft] = useState(() => selectedText ?? '')
  const [approved, setApproved] = useState<ApprovedContext | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [sending, setSending] = useState(false)
  const [digest, setDigest] = useState<{
    text: string
    value: string
  } | null>(null)
  const [digestError, setDigestError] = useState<string | null>(null)
  const sendingRef = useRef(false)
  // Bumped whenever the thing being approved changes. A request that resolves after
  // the user moved to another action/selection must not publish its approval.
  const reviewGeneration = useRef(0)
  const digestRevision = useRef(0)
  // Editing a profile in Settings keeps its id; the fields that decide where text
  // goes are part of the approval, so they belong in the invalidation key too.
  const profileRevision = profile
    ? `${profile.id}:${profile.endpoint}:${profile.modelId}:${profile.updatedAt}`
    : null

  // A new selection starts a new draft. Editing the draft for the current selection
  // survives action/profile changes — those only invalidate the approval.
  useEffect(() => {
    setDraft(selectedText ?? '')
  }, [selectedText])

  // A new selection/action/profile invalidates a previous approval: the user must see
  // the text they are about to send, and the old approval was for different inputs.
  useEffect(() => {
    reviewGeneration.current += 1
    setApproved(null)
    setRefusal(null)
    setCopied(false)
  }, [
    selectedText,
    action,
    profileRevision,
    hostId,
    sessionId,
    backendSessionId,
  ])

  // Build the candidate from the final draft whenever it changes. A full-range
  // replacement keeps the existing edit model, but the request receives only the
  // resulting text and digest — never the original or the edit.
  const built = useMemo(() => {
    if (!selectedText) return null
    return buildContext({
      kind: ACTION_CONTEXT[action],
      action,
      hostId,
      sessionId,
      backendSessionId,
      text: selectedText,
      redactionEdits:
        draft === selectedText
          ? []
          : [{ start: 0, end: selectedText.length, replacement: draft }],
    })
  }, [selectedText, draft, action, hostId, sessionId, backendSessionId])

  const candidate = built?.ok ? built.context : null
  const candidateText = candidate?.text ?? null
  const digesting =
    candidateText !== null &&
    digest?.text !== candidateText &&
    digestError === null
  const contextProblem =
    built && !built.ok
      ? built.problem
      : digestError
        ? { reason: 'digest-failed' as const, detail: digestError }
        : null

  // Hash the final text off the render path. The revision is checked on resolve, so
  // a slow digest for text the user has already replaced can never become current.
  useEffect(() => {
    const revision = ++digestRevision.current
    setDigest(null)
    setDigestError(null)
    if (candidateText === null) return
    let cancelled = false
    void createHashOf(candidateText)
      .then(value => {
        if (cancelled || digestRevision.current !== revision) return
        setDigest({ text: candidateText, value })
      })
      .catch((error: unknown) => {
        if (cancelled || digestRevision.current !== revision) return
        setDigestError(error instanceof Error ? error.message : String(error))
      })
    return () => {
      cancelled = true
    }
  }, [candidateText])

  const start = useCallback(async () => {
    if (
      !profile ||
      !candidate ||
      !digest ||
      digest.text !== candidate.text ||
      digestError !== null ||
      sendingRef.current
    ) {
      return
    }
    sendingRef.current = true
    setSending(true)
    setRefusal(null)
    const generation = reviewGeneration.current
    const destination: ApprovalDestination = {
      profileId: profile.id,
      endpoint: profile.endpoint,
      modelId: profile.modelId,
    }
    const approvedContext: ApprovedContext = {
      ...candidate,
      contentSha256: digest.value,
      approved: true,
      destination,
    }
    try {
      const result: StartResult = await runner.start({
        action,
        profile,
        context: approvedContext,
      })
      if (reviewGeneration.current !== generation) return
      if (!result.ok) {
        setRefusal(result.message)
        return
      }
      setApproved(approvedContext)
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }, [action, candidate, digest, digestError, profile, runner])

  const restore = useCallback(() => {
    setDraft(selectedText ?? '')
  }, [selectedText])

  /**
   * Return to review after a retryable failure.
   *
   * The design asks Retry to re-open the review surface and mint a new request id,
   * not to silently resend the previous approval. The draft and its digest survive
   * so the user does not have to retype anything, but Send is a new explicit action.
   */
  const retry = useCallback(() => {
    reviewGeneration.current += 1
    setApproved(null)
    setRefusal(null)
    setCopied(false)
  }, [])

  return {
    draft,
    setDraft,
    approved,
    refusal,
    copied,
    setCopied,
    sending,
    digesting,
    candidate,
    contextProblem,
    start,
    restore,
    retry,
  }
}
