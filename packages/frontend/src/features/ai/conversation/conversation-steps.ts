import type { ChatKey } from './locale'
import type { ConversationTurn } from './types'

export type StepStatus =
  | 'queued'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'

export interface ConversationStep {
  id: string
  kind: 'model' | 'tool' | 'render' | 'final'
  labelKey: ChatKey
  status: StepStatus
  statusKey: ChatKey
  detail: string | null
}

const STATUS_KEY: Record<StepStatus, ChatKey> = {
  queued: 'stepQueued',
  running: 'stepRunning',
  succeeded: 'stepSucceeded',
  failed: 'failed',
  cancelled: 'stopped',
}

const MODEL_STATUS: Record<ConversationTurn['status'], StepStatus> = {
  requested: 'queued',
  reading: 'running',
  writing: 'running',
  done: 'succeeded',
  stopped: 'cancelled',
  failed: 'failed',
}

/** Project the one current turn into the visible Agent Step timeline. */
export function conversationSteps(turn: ConversationTurn): ConversationStep[] {
  const steps: ConversationStep[] = [
    {
      id: `${turn.id}-model`,
      kind: 'model',
      labelKey: 'modelStep',
      status: MODEL_STATUS[turn.status],
      statusKey: STATUS_KEY[MODEL_STATUS[turn.status]],
      detail: turn.reasoning
        ? `${turn.reasoning.requested} → ${turn.reasoning.applied}`
        : null,
    },
  ]
  if (turn.tool) {
    const status: StepStatus =
      turn.tool.status === 'requested'
        ? 'queued'
        : turn.tool.status === 'running'
          ? 'running'
          : turn.tool.status === 'succeeded'
            ? 'succeeded'
            : 'failed'
    steps.push({
      id: `${turn.id}-tool`,
      kind: 'tool',
      labelKey: 'toolStep',
      status,
      statusKey: STATUS_KEY[status],
      detail: turn.tool.summary || turn.tool.name,
    })
  }
  if (turn.sample) {
    steps.push({
      id: `${turn.id}-render`,
      kind: 'render',
      labelKey: 'renderStep',
      status: 'succeeded',
      statusKey: STATUS_KEY.succeeded,
      detail: turn.sample.hostLabel,
    })
  }
  if (turn.answer || turn.status === 'done' || turn.status === 'stopped') {
    steps.push({
      id: `${turn.id}-final`,
      kind: 'final',
      labelKey: 'finalStep',
      status:
        turn.status === 'stopped'
          ? 'cancelled'
          : turn.status === 'failed'
            ? 'failed'
            : turn.answer
              ? 'succeeded'
              : 'failed',
      statusKey:
        turn.status === 'stopped'
          ? STATUS_KEY.cancelled
          : turn.status === 'failed' || !turn.answer
            ? STATUS_KEY.failed
            : STATUS_KEY.succeeded,
      detail: null,
    })
  }
  return steps
}
