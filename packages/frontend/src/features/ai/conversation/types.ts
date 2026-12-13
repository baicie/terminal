import type { ProbeResult } from '@/features/inspector/server-inspector'
import type { ResourceOwner } from '@/features/genui/live-resource'
import type { AiFailure } from '../ai-run-state'
import type { AppliedReasoning } from '../ai-ipc'

export type ConversationAction = 'chat' | 'inspect-server-resource'

export type TurnPhase =
  | 'requested'
  | 'reading'
  | 'writing'
  | 'done'
  | 'stopped'
  | 'failed'

export interface ResourceReading {
  readonly digest: string
  readonly correlationId: string
  readonly revision: number
  readonly owner: ResourceOwner
  readonly hostLabel: string
  readonly snapshot: Readonly<ProbeResult>
  readonly observedAt: number
  readonly source: readonly string[]
  readonly memoryPercent: number | null
  readonly diskPercent: number | null
  readonly freeBytes: number | null
}

export interface ToolStep {
  readonly id: string
  readonly name: string
  readonly correlationId?: string
  readonly startedAt: number
  finishedAt?: number
  status: 'requested' | 'running' | 'succeeded' | 'failed'
  hostLabel: string | null
  summary: string
}

export interface ConversationTurn {
  readonly id: number
  runId: string
  readonly owner: string
  readonly question: string
  answer: string
  readonly action: ConversationAction
  status: TurnPhase
  readonly references: readonly string[]
  sample?: ResourceReading
  tool?: ToolStep
  failure?: AiFailure
  reasoning?: AppliedReasoning
}

export interface ConversationState {
  readonly turns: readonly ConversationTurn[]
  readonly draft: string
  readonly quoted: number | null
  readonly omitRefs: boolean
  /** Don't carry prior turns when the next destination hasn't been approved. */
  readonly omitHistory: boolean
  readonly activeId: number | null
}
