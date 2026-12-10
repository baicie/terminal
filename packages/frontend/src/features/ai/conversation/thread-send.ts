import type { AiRunner } from '../ai-runner'
import { buildContext, type ApprovedContext } from '../context-review'
import { createHashOf } from '../content-hash'
import type { ModelProfilePublic } from '../model-profile'
import { buildChatText, readingTime, selectReferences } from './model'
import type { ThreadStore } from './thread-state'
import type {
  ConversationAction,
  ConversationState,
  ConversationTurn,
  ResourceReading,
} from './types'

export interface SendRuntime {
  runner: AiRunner
  profile: ModelProfilePublic | null
  hostId: string | null
  tabId: string | null
  backendSessionId: string | null
  selectedText: string | null
}

interface SendHooks {
  store: ThreadStore
  owner(): string
  runtime(): SendRuntime | null
  nextId(): number
  isCurrent(id: number): boolean
  fail(id: number, message: string): void
  settleCancelled(id: number): void
  setAbort(controller: AbortController | null): void
}

/**
 * Assemble and start one turn.
 *
 * The current question is sent as its own field (`question`); history, samples
 * and the selection stay in `text` as delimited data. The approval digest covers
 * that exact combined payload, and the AbortSignal closes the window between
 * confirm and dispatch.
 */
export async function sendTurn(
  question: string,
  action: ConversationAction,
  hooks: SendHooks,
  selectedText?: string | null,
): Promise<void> {
  const state = hooks.store.snapshot()
  if (state.activeId !== null) return
  const text = question.trim()
  if (action === 'chat' && text.length === 0) return
  const runtime = hooks.runtime()
  const id = hooks.nextId()
  const refs =
    action === 'chat'
      ? references(hooks.store, hooks.owner(), question)
      : ([] as ResourceReading[])
  const turn: ConversationTurn = {
    id,
    runId: '',
    owner: hooks.owner(),
    question: text || question,
    answer: '',
    action,
    status: 'requested',
    references: refs.map(readingTime),
  }
  hooks.store.append(turn)
  if (!runtime?.profile) {
    hooks.fail(id, 'Choose a model profile before sending.')
    return
  }
  const prompt =
    action === 'chat'
      ? buildChatText(
          text,
          state.omitHistory
            ? []
            : state.turns.filter(item => item.owner === hooks.owner()),
          refs,
          selectedText === undefined ? runtime.selectedText : selectedText,
        )
      : { question: text, context: null }
  const approvalText = prompt.context
    ? `${prompt.question}\n\n${prompt.context}`
    : prompt.question
  const built = buildContext({
    kind: 'output',
    action,
    hostId: runtime.hostId,
    sessionId: runtime.tabId,
    backendSessionId: runtime.backendSessionId,
    text: approvalText,
    approved: false,
    question: prompt.question,
  })
  if (!built.ok) {
    hooks.fail(id, 'This message is too large to send.')
    return
  }
  try {
    const digest = await createHashOf(built.context.text)
    if (!hooks.isCurrent(id)) {
      hooks.settleCancelled(id)
      return
    }
    const context: ApprovedContext = {
      ...built.context,
      contentSha256: digest,
      approved: true,
      destination: {
        profileId: runtime.profile.id,
        endpoint: runtime.profile.endpoint,
        modelId: runtime.profile.modelId,
      },
    }
    if (!hooks.isCurrent(id)) {
      hooks.settleCancelled(id)
      return
    }
    const abort = new AbortController()
    hooks.setAbort(abort)
    const result = await runtime.runner.start({
      action,
      profile: runtime.profile,
      context,
      signal: abort.signal,
    })
    hooks.setAbort(null)
    if (!hooks.isCurrent(id)) {
      if (result.ok) runtime.runner.cancel()
      hooks.settleCancelled(id)
      return
    }
    if (!result.ok) {
      hooks.fail(id, result.message)
      return
    }
    if (!hooks.store.turn(id)?.runId) {
      hooks.store.updateTurn(id, { runId: result.runId })
    }
  } catch (error) {
    hooks.fail(id, error instanceof Error ? error.message : String(error))
  }
}

function references(
  store: ThreadStore,
  owner: string,
  question: string,
): ResourceReading[] {
  const state: ConversationState = store.snapshot()
  return selectReferences(
    state.turns.filter(turn => turn.owner === owner),
    question,
    state.quoted,
    state.omitRefs,
  )
}
