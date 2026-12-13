import { describe, expect, it } from 'vitest'
import { conversationSteps } from './conversation-steps'
import type { ConversationTurn, ResourceReading } from './types'

function turn(overrides: Partial<ConversationTurn> = {}): ConversationTurn {
  return {
    id: 1,
    runId: 'run-1',
    owner: 'tab-1|session-1',
    question: 'check disk',
    answer: '',
    action: 'inspect-server-resource',
    status: 'requested',
    references: [],
    ...overrides,
  }
}

function sample(): ResourceReading {
  return {
    digest: 'd',
    correlationId: 'c',
    revision: 1,
    owner: { hostId: 'h', tabId: 't', backendSessionId: 's', generation: 1 },
    hostLabel: 'prod',
    snapshot: {} as ResourceReading['snapshot'],
    observedAt: 1,
    source: [],
    memoryPercent: 50,
    diskPercent: 5,
    freeBytes: 1,
  }
}

describe('conversation step projection', () => {
  it('shows model, tool, card and final steps in order', () => {
    const steps = conversationSteps(
      turn({
        status: 'done',
        answer: 'disk is 5%',
        sample: sample(),
        tool: {
          id: 'tool-1',
          name: 'inspect_server_resource',
          status: 'succeeded',
          startedAt: 1,
          finishedAt: 2,
          hostLabel: 'prod',
          summary: 'linux · 5%',
        },
        reasoning: {
          requested: 'high',
          applied: 'high',
          adapterField: 'reasoning_effort',
          budgetTokens: 8192,
          fallback: 'none',
        },
      }),
    )
    expect(steps.map(step => step.kind)).toEqual([
      'model',
      'tool',
      'render',
      'final',
    ])
    expect(steps[0].detail).toBe('high → high')
    expect(steps.every(step => step.status === 'succeeded')).toBe(true)
  })

  it('does not invent tool or card steps before they happen', () => {
    expect(conversationSteps(turn()).map(step => step.kind)).toEqual(['model'])
  })

  it('marks a failed final answer without claiming success', () => {
    const steps = conversationSteps(turn({ status: 'done', answer: '' }))
    expect(steps.at(-1)?.kind).toBe('final')
    expect(steps.at(-1)?.status).toBe('failed')
  })
})
