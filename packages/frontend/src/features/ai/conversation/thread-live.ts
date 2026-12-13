import type { AiRun } from '../ai-run-state'
import {
  getLiveResourceState,
  subscribeLiveResource,
} from '@/features/genui/live-resource'
import { getLiveTrace, subscribeLiveTrace } from '@/features/genui/live-trace'
import { useRightPanelStore } from '@/store/right-panel-store'
import {
  conversationOwnerKey,
  phaseFor,
  readingFromLive,
  readingTime,
} from './model'
import { traceIsCommit, traceMatches, tracePatch } from './trace'
import type { ThreadStore } from './thread-state'
import type { ConversationTurn } from './types'

interface LiveHandlers {
  store: ThreadStore
  owner(): string
  ignoredRun(runId: string): boolean
  hostLabel(): string | null
  activeTurn(): ConversationTurn | null
  stop(): void
}

/**
 * Bridge one tab thread to the model runner and the live GenUI surface.
 *
 * Kept out of `thread.ts` so the send/cancel state machine and the subscription
 * plumbing stay independently reviewable.
 */
export function subscribeThreadLive(
  runner: { subscribe(listener: (run: AiRun) => void): () => void },
  handlers: LiveHandlers,
): () => void {
  const unsubscribers: Array<() => void> = []
  unsubscribers.push(
    runner.subscribe(run => {
      if (run.runId && handlers.ignoredRun(run.runId)) return
      const turn = turnForRun(handlers, run)
      if (!turn) return
      if (!turn.runId && run.runId) {
        handlers.store.updateTurn(turn.id, { runId: run.runId })
      }
      const current = handlers.store.turn(turn.id)
      if (!current || run.runId !== current.runId) return
      const status = phaseFor(run, current)
      handlers.store.updateTurn(current.id, {
        answer: run.text,
        status,
        ...(run.failure ? { failure: run.failure } : {}),
        ...(run.reasoning ? { reasoning: run.reasoning } : {}),
      })
      if (current.action === 'inspect-server-resource') {
        captureLive(handlers, current.id)
      }
      if (status === 'done' || status === 'stopped' || status === 'failed') {
        handlers.store.patch({ activeId: null })
      }
    }),
  )
  unsubscribers.push(
    subscribeLiveResource(() => {
      const turn = handlers.activeTurn()
      if (turn?.action === 'inspect-server-resource') {
        captureLive(handlers, turn.id)
      }
    }),
  )
  unsubscribers.push(
    subscribeLiveTrace(() => {
      const turn = handlers.activeTurn()
      if (!turn || turn.action !== 'inspect-server-resource') return
      const event = getLiveTrace().at(-1)
      if (!event || !traceMatches(turn, event)) return
      const patch = tracePatch(turn, event, handlers.hostLabel())
      if (patch) handlers.store.updateTurn(turn.id, patch)
      if (traceIsCommit(event)) captureLive(handlers, turn.id)
    }),
  )
  unsubscribers.push(
    useRightPanelStore.subscribe(state => {
      if (state.rightPanel !== 'ai') handlers.stop()
    }),
  )
  return () => {
    for (const unsubscribe of unsubscribers) unsubscribe()
  }
}

function captureLive(handlers: LiveHandlers, id: number): void {
  const turn = handlers.store.turn(id)
  if (
    !turn ||
    (turn.status !== 'requested' &&
      turn.status !== 'reading' &&
      turn.status !== 'writing')
  ) {
    return
  }
  const live = getLiveResourceState()
  if (
    !live ||
    conversationOwnerKey(live.owner.tabId, live.owner.backendSessionId) !==
      turn.owner
  ) {
    return
  }
  const sample = readingFromLive(
    live,
    handlers.hostLabel() ?? live.target.hostLabel,
  )
  handlers.store.updateTurn(id, {
    sample,
    status: 'writing',
    tool: turn.tool
      ? {
          ...turn.tool,
          status: 'succeeded',
          finishedAt: turn.tool.finishedAt ?? Date.now(),
          summary: `${live.snapshot.platform ?? 'host'} · ${readingTime(sample)}`,
        }
      : undefined,
  })
}

function turnForRun(
  handlers: LiveHandlers,
  run: AiRun,
): ConversationTurn | null {
  const store = handlers.store
  if (run.runId) {
    const matched = store
      .snapshot()
      .turns.find(turn => turn.runId === run.runId)
    if (matched) return matched
  }
  if (
    conversationOwnerKey(run.sessionId, run.backendSessionId) !==
    handlers.owner()
  ) {
    return null
  }
  const activeId = store.snapshot().activeId
  if (activeId === null) return null
  const active =
    store.snapshot().turns.find(turn => turn.id === activeId) ?? null
  if (!active) return null
  if (active.runId && active.runId !== run.runId) return null
  return active.runId === '' && run.status === 'preparing' ? active : null
}
