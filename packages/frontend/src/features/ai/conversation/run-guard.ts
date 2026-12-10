import type { AiRun } from '../ai-run-state'
import type { ConversationTurn } from './types'

/** Does this turn still own the runner's live run? */
export function ownsLiveRun(
  turn: ConversationTurn | undefined,
  run: AiRun | null,
): boolean {
  if (!run?.runId || !turn) return false
  if (
    run.status !== 'preparing' &&
    run.status !== 'awaiting-context' &&
    run.status !== 'running' &&
    run.status !== 'streaming' &&
    run.status !== 'cancelling'
  ) {
    return false
  }
  return turn.runId === '' || turn.runId === run.runId
}

/** Bounded tombstone set for runs whose late events belong to a stopped turn. */
export class IgnoredRuns {
  private readonly ids = new Set<string>()

  add(runId: string | undefined): void {
    if (!runId) return
    this.ids.add(runId)
    while (this.ids.size > 32) {
      const oldest = this.ids.values().next().value
      if (oldest === undefined) break
      this.ids.delete(oldest)
    }
  }

  has(runId: string): boolean {
    return this.ids.has(runId)
  }
}
