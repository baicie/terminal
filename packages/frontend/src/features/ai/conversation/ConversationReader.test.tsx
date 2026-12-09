import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/features/genui/LiveResourcePanel', () => ({
  LiveResourcePanel: () => <div data-testid="live-surface" />,
}))

import { ConversationLiveSurface } from './ConversationLiveSurface'
import type { ConversationTurn } from './types'

const active: ConversationTurn = {
  id: 1,
  runId: 'run-1',
  owner: 'tab-1:session-a',
  question: 'inspect',
  answer: '',
  action: 'inspect-server-resource',
  status: 'reading',
  references: [],
}

describe('ConversationReader', () => {
  it('keeps the active live surface mounted when Reports is shown', async () => {
    const props = {
      turn: active,
      hostId: 'host-a',
      sessionId: 'session-a',
      hostLabel: 'Host A',
    }
    const { rerender } = render(
      <ConversationLiveSurface view="chat" {...props} />,
    )
    expect(screen.getByTestId('live-surface')).toBeTruthy()
    rerender(<ConversationLiveSurface view="reports" {...props} />)
    expect(screen.getByTestId('live-surface')).toBeTruthy()
  })
})
