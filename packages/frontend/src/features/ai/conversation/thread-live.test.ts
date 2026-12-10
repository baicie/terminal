import { describe, expect, it } from 'vitest'
import { idleRun, type AiRun } from '../ai-run-state'
import { subscribeThreadLive } from './thread-live'
import { ThreadStore } from './thread-state'
import type { ConversationTurn } from './types'

const turn: ConversationTurn = {
  id: 1,
  runId: '',
  owner: 'tab-1:session-a',
  question: 'new message',
  answer: '',
  action: 'chat',
  status: 'requested',
  references: [],
}

function runner() {
  let listener: ((run: AiRun) => void) | null = null
  return {
    subscribe(next: (run: AiRun) => void) {
      listener = next
      return () => {
        listener = null
      }
    },
    emit(run: AiRun) {
      listener?.(run)
    },
  }
}

function cancelledOldRun(): AiRun {
  return {
    ...idleRun(),
    runId: 'old-run',
    sessionId: 'tab-1',
    backendSessionId: 'session-a',
    status: 'cancelled',
  }
}

describe('thread live bridge', () => {
  it('ignores a late cancel acknowledgement from the previous run', () => {
    const store = new ThreadStore()
    store.append(turn)
    const fake = runner()
    const unsubscribe = subscribeThreadLive(fake, {
      store,
      owner: () => 'tab-1:session-a',
      ignoredRun: runId => runId === 'old-run',
      hostLabel: () => null,
      activeTurn: () => turn,
      stop: () => undefined,
    })
    fake.emit(cancelledOldRun())
    expect(store.snapshot().activeId).toBe(1)
    expect(store.turn(1)?.status).toBe('requested')
    unsubscribe()
  })

  it('does not attach a run from another SSH session to the active turn', () => {
    const store = new ThreadStore()
    store.append(turn)
    const fake = runner()
    const unsubscribe = subscribeThreadLive(fake, {
      store,
      owner: () => 'tab-1:session-a',
      ignoredRun: () => false,
      hostLabel: () => null,
      activeTurn: () => turn,
      stop: () => undefined,
    })
    fake.emit({
      ...cancelledOldRun(),
      runId: 'other-run',
      backendSessionId: 'session-b',
    })
    expect(store.snapshot().activeId).toBe(1)
    expect(store.turn(1)?.runId).toBe('')
    unsubscribe()
  })
})
