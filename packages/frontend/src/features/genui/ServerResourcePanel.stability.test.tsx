import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/locales'

const { mountResourceCard } = vi.hoisted(() => ({
  mountResourceCard: vi.fn(),
}))
vi.mock('./resource-card-controller', () => ({ mountResourceCard }))

import { ServerResourcePanel } from './ServerResourcePanel'

beforeEach(async () => {
  await i18n.changeLanguage('en')
  mountResourceCard.mockReset()
  mountResourceCard.mockReturnValue({
    close: vi.fn(),
    commit: vi.fn(),
    refresh: vi.fn(),
    onAction: vi.fn(),
  })
})

describe('resource card stability', () => {
  it('does not remount an open card when the readActive identity changes', () => {
    const { rerender } = render(
      <ServerResourcePanel
        hostId="host-a"
        sessionId="session-a"
        hostLabel="Host A"
        readActive={() => ({ hostId: 'host-a', sessionId: 'session-a' })}
      />,
    )
    fireEvent.click(
      screen.getByRole('button', { name: /view server resources/i }),
    )
    expect(mountResourceCard).toHaveBeenCalledTimes(1)

    rerender(
      <ServerResourcePanel
        hostId="host-a"
        sessionId="session-a"
        hostLabel="Host A"
        readActive={() => ({ hostId: 'host-a', sessionId: 'session-a' })}
      />,
    )
    expect(
      mountResourceCard,
      'a selection re-render must not dispose and re-probe the visible card',
    ).toHaveBeenCalledTimes(1)
  })
})
