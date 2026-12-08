import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/locales'

const { mountResourceCard } = vi.hoisted(() => ({
  mountResourceCard: vi.fn((options: { createError: (message: string) => void }) => {
    options.createError('create')
    return null
  }),
}))

vi.mock('./resource-card-controller', () => ({ mountResourceCard }))
vi.mock('@/store/app', () => ({
  useAppStore: {
    getState: () => ({
      activeTabId: 'tab-a',
      tabs: [{ id: 'tab-a', hostId: 'host-a', label: 'prod-a' }],
    }),
  },
}))
vi.mock('@/features/terminal/services/terminal-session-ids', () => ({
  sessionIdForTab: () => 'session-a',
}))

import { LiveResourcePanel } from './LiveResourcePanel'
import { __resetLiveResourceForTests } from './live-resource'

beforeEach(async () => {
  __resetLiveResourceForTests()
  mountResourceCard.mockClear()
  await i18n.changeLanguage('en')
})

describe('the live resource surface creation failure', () => {
  it('shows the error and retries the mount', async () => {
    render(
      <LiveResourcePanel hostId="host-a" sessionId="session-a" hostLabel="prod-a" />,
    )

    await waitFor(() =>
      expect(
        screen.getByTestId('genui-live-resource-create-error').textContent,
      ).toContain('Could not create the resource surface.'),
    )
    expect(mountResourceCard).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(mountResourceCard).toHaveBeenCalledTimes(2))
  })
})
