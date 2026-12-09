import type { ConversationState, ConversationTurn } from './types'

export const MAX_TURNS = 50

/** The observable state and listener fan-out shared by a tab's thread. */
export class ThreadStore {
  private listeners = new Set<() => void>()
  private value: ConversationState = {
    turns: [],
    draft: '',
    quoted: null,
    omitRefs: false,
    omitHistory: false,
    activeId: null,
  }

  snapshot = (): ConversationState => this.value

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  turn(id: number): ConversationTurn | undefined {
    return this.value.turns.find(item => item.id === id)
  }

  append(turn: ConversationTurn): void {
    this.patch({
      turns: [...this.value.turns, turn].slice(-MAX_TURNS),
      activeId: turn.id,
      draft: '',
      quoted: null,
      omitRefs: false,
    })
  }

  updateTurn(id: number, patch: Partial<ConversationTurn>): void {
    this.patch({
      turns: this.value.turns.map(turn =>
        turn.id === id ? { ...turn, ...patch } : turn,
      ),
    })
  }

  patch(patch: Partial<ConversationState>): void {
    this.value = { ...this.value, ...patch }
    for (const listener of this.listeners) {
      try {
        listener()
      } catch {
        // A broken consumer must not stop the thread.
      }
    }
  }

  release(): void {
    this.listeners.clear()
  }
}
