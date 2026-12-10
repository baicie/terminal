import { describe, expect, it } from 'vitest'
import { ThreadStore } from './thread-state'
import type { ConversationTurn } from './types'

const turn: ConversationTurn = {
  id: 1,
  runId: '',
  owner: 'tab-1:session-a',
  question: 'second',
  answer: '',
  action: 'chat',
  status: 'requested',
  references: [],
}

describe('ThreadStore', () => {
  it('keeps attachment exclusions after a send starts', () => {
    const store = new ThreadStore()
    store.patch({ omitRefs: true, omitHistory: true, quoted: 1 })
    store.append(turn)
    expect(store.snapshot()).toMatchObject({
      activeId: 1,
      quoted: null,
      omitRefs: true,
      omitHistory: true,
    })
  })
})
