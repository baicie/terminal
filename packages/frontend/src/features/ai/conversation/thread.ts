import type { AiRunner } from '../ai-runner'
import type { ModelProfilePublic } from '../model-profile'
import { buildChatText, conversationOwnerKey, selectReferences } from './model'
import { subscribeThreadLive } from './thread-live'
import { sendTurn } from './thread-send'
import { ThreadStore } from './thread-state'
import { IgnoredRuns, ownsLiveRun } from './run-guard'
import type {
  ConversationAction,
  ConversationState,
  ConversationTurn,
  ResourceReading,
} from './types'

export interface ConversationRuntime {
  runner: AiRunner
  profile: ModelProfilePublic | null
  hostId: string | null
  tabId: string | null
  backendSessionId: string | null
  hostLabel: string | null
  selectedText: string | null
}

/**
 * One tab's conversation.
 *
 * This class owns identity and lifecycle: the owner key (tab + backend session),
 * the turn currently awaiting an answer, and the cancel tickets that stop a
 * second request from being dispatched after the user pressed Stop. Prompt
 * assembly lives in `thread-send`; runner/live subscriptions live in
 * `thread-live`; the observable state lives in `ThreadStore`.
 */
export class ConversationThread {
  private readonly state = new ThreadStore()
  private key = ''
  private sequence = 0
  private cancelled = new Set<number>()
  private ignoredRuns = new IgnoredRuns()
  private abort: AbortController | null = null
  private runtime: ConversationRuntime | null = null
  private subscribedRunner: AiRunner | null = null
  private unsubscribeLive: (() => void) | null = null

  snapshot = (): ConversationState => this.state.snapshot()

  subscribe = (listener: () => void): (() => void) =>
    this.state.subscribe(listener)

  bind(runtime: ConversationRuntime): void {
    const next = conversationOwnerKey(runtime.tabId, runtime.backendSessionId)
    if (this.key !== next) {
      this.abandon('The SSH session changed before the answer arrived.')
      this.key = next
      this.state.patch({
        quoted: null,
        omitRefs: false,
        omitHistory: false,
        activeId: null,
      })
    }
    this.runtime = runtime
    this.subscribeRunner(runtime.runner)
  }

  draft(draft: string): void {
    this.state.patch({ draft })
  }

  quote(id: number, prompt: string): void {
    this.state.patch({
      quoted: id,
      omitRefs: false,
      draft: this.state.snapshot().draft || prompt,
    })
  }

  removeRefs(): void {
    this.state.patch({ quoted: null, omitRefs: true })
  }

  removeHistory(): void {
    this.state.patch({ omitHistory: true })
  }

  includeHistory(): void {
    this.state.patch({ omitHistory: false })
  }

  /**
   * A destination change is not permission to carry the old conversation to a
   * different endpoint. Drop every optional attachment; the user can deliberately
   * re-add the selection or quote a report before sending.
   */
  forgetAttachments(): void {
    this.runtime = this.runtime ? { ...this.runtime, selectedText: null } : null
    this.state.patch({ quoted: null, omitRefs: true, omitHistory: true })
  }

  stop(): void {
    const id = this.state.snapshot().activeId
    if (id === null) return
    this.cancelled.add(id)
    this.ignoredRuns.add(this.state.turn(id)?.runId)
    this.ignoredRuns.add(this.runtime?.runner.current().runId)
    this.abort?.abort()
    this.abort = null
    this.runtime?.runner.cancel()
    const current = this.state.turn(id)
    if (
      current?.status === 'requested' ||
      current?.status === 'reading' ||
      current?.status === 'writing'
    ) {
      this.state.updateTurn(id, { status: 'stopped' })
    }
    /*
     * Keep the turn busy until the runner acknowledges cancellation. Clearing
     * activeId here let the next send race the still-cancelling run and fail
     * with `run-in-progress`.
     */
    if (!ownsLiveRun(current, this.runtime?.runner.current() ?? null)) {
      this.state.patch({ activeId: null })
    }
  }

  clear(): void {
    this.stop()
    this.state.patch({
      turns: [],
      quoted: null,
      omitRefs: false,
      omitHistory: false,
    })
  }

  send(
    question: string,
    action: ConversationAction,
    selectedText?: string | null,
  ): Promise<void> {
    return sendTurn(
      question,
      action,
      {
        store: this.state,
        owner: () => this.key,
        runtime: () => this.runtime,
        nextId: () => ++this.sequence,
        isCurrent: id => this.isCurrent(id),
        fail: (id, message) => this.fail(id, message),
        settleCancelled: id => this.settleCancelled(id),
        setAbort: controller => {
          this.abort = controller
        },
      },
      selectedText,
    )
  }

  references(question: string): ResourceReading[] {
    const state = this.state.snapshot()
    return selectReferences(
      state.turns.filter(turn => turn.owner === this.key),
      question,
      state.quoted,
      state.omitRefs,
    )
  }

  /** The exact approved text the next send would carry, for the disclosure UI. */
  preview(question: string, selectedText?: string | null): string {
    const state = this.state.snapshot()
    const runtime = this.runtime
    const text = question.trim()
    if (!runtime || text.length === 0) return text
    const prompt = buildChatText(
      text,
      state.omitHistory
        ? []
        : state.turns.filter(turn => turn.owner === this.key),
      this.references(text),
      selectedText === undefined ? runtime.selectedText : selectedText,
    )
    return prompt.context
      ? `${prompt.question}\n\n${prompt.context}`
      : prompt.question
  }

  /** Release listeners without cancelling: used when a closed tab is evicted. */
  release(): void {
    this.unsubscribeLive?.()
    this.unsubscribeLive = null
    this.subscribedRunner = null
    this.state.release()
  }

  private subscribeRunner(runner: AiRunner): void {
    if (this.subscribedRunner === runner) return
    this.unsubscribeLive?.()
    this.unsubscribeLive = null
    this.subscribedRunner = runner
    this.unsubscribeLive = subscribeThreadLive(runner, {
      store: this.state,
      owner: () => this.key,
      hostLabel: () => this.runtime?.hostLabel ?? null,
      ignoredRun: runId => this.ignoredRuns.has(runId),
      activeTurn: () => this.activeTurn(),
      stop: () => this.stop(),
    })
  }

  private activeTurn(): ConversationTurn | null {
    const runId = this.runtime?.runner.current().runId ?? ''
    if (runId) {
      const matched = this.state
        .snapshot()
        .turns.find(turn => turn.runId === runId)
      if (matched) return matched
    }
    const activeId = this.state.snapshot().activeId
    if (activeId === null) return null
    const active = this.state.turn(activeId) ?? null
    return active?.runId ? null : active
  }

  private fail(id: number, message: string): void {
    const turn = this.state.turn(id)
    if (turn && (turn.status === 'stopped' || this.cancelled.has(id))) {
      this.cancelled.delete(id)
      this.state.patch({ activeId: null })
      return
    }
    this.cancelled.delete(id)
    this.state.updateTurn(id, {
      status: 'failed',
      failure: { kind: 'bad-response', message },
    })
    this.state.patch({ activeId: null })
  }

  private isCurrent(id: number): boolean {
    return this.state.snapshot().activeId === id && !this.cancelled.has(id)
  }

  private settleCancelled(id: number): void {
    this.cancelled.delete(id)
    const turn = this.state.turn(id)
    if (
      turn &&
      (turn.status === 'requested' ||
        turn.status === 'reading' ||
        turn.status === 'writing')
    ) {
      this.state.updateTurn(id, { status: 'stopped' })
    }
  }

  private abandon(message: string): void {
    const id = this.state.snapshot().activeId
    const runTurn =
      id === null
        ? this.state
            .snapshot()
            .turns.find(
              turn =>
                turn.runId !== '' &&
                (turn.status === 'requested' ||
                  turn.status === 'reading' ||
                  turn.status === 'writing'),
            )
        : null
    const target = id ?? runTurn?.id ?? null
    if (target !== null) {
      this.cancelled.add(target)
      this.ignoredRuns.add(this.state.turn(target)?.runId)
      this.ignoredRuns.add(this.runtime?.runner.current().runId)
      this.abort?.abort()
      this.abort = null
      this.state.updateTurn(target, {
        status: 'stopped',
        failure: { kind: 'cancelled', message },
      })
    }
    this.unsubscribeLive?.()
    this.unsubscribeLive = null
    this.subscribedRunner = null
    this.runtime?.runner.cancel()
    this.state.patch({ activeId: null })
  }
}
