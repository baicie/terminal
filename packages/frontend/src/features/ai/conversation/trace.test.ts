import { describe, expect, it } from 'vitest'
import type { LiveTraceEvent } from '@/features/genui/live-trace'
import { tracePatch } from './trace'
import type { ConversationTurn } from './types'

const turn: ConversationTurn = {
  id: 1,
  runId: 'run-1',
  owner: 'tab-1:session-a',
  question: 'inspect',
  answer: '',
  action: 'inspect-server-resource',
  status: 'reading',
  references: [],
  tool: {
    id: 'call-1',
    name: 'inspect_server_resource',
    correlationId: 'live:run-1',
    startedAt: 1,
    status: 'running',
    hostLabel: 'Host A',
    summary: '',
  },
}

function commit(schemaValid: boolean): LiveTraceEvent {
  return {
    type: 'surface.commit',
    correlationId: 'live:run-1',
    surfaceId: 'surface-1',
    revision: 1,
    snapshotDigest: 'a'.repeat(64),
    schemaValid,
  } as LiveTraceEvent
}

describe('conversation trace', () => {
  it('does not call a rejected surface commit a success', () => {
    expect(tracePatch(turn, commit(false), 'Host A')?.tool).toMatchObject({
      status: 'failed',
      summary: 'The card rejected this snapshot.',
    })
  })

  it('keeps a successful surface commit observable', () => {
    expect(tracePatch(turn, commit(true), 'Host A')?.tool).toMatchObject({
      status: 'succeeded',
      summary: 'aaaaaaaaaaaa',
    })
  })
})
