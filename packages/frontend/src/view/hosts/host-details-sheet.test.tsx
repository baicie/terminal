import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Host } from '@/types'
import i18n from '@/locales'
import { HostDetailsSheet } from './host-details-sheet'

vi.mock('@/service/database', () => ({
  getKnownHosts: vi.fn(async () => [
    {
      id: 'kh-1',
      hostname: 'web-1.internal',
      port: 22,
      fingerprint: 'SHA256:known-fingerprint',
      key_type: null,
      added_at: 1,
    },
  ]),
}))

vi.mock('@/features/connection-explorer/recent-connections', () => ({
  loadRecentHosts: vi.fn(async () => []),
}))

vi.mock('@/hooks/use-breakpoint', () => ({
  useIsMobile: () => false,
}))

const host = {
  id: 'h-1',
  name: 'web-1',
  hostname: 'web-1.internal',
  port: 22,
  username: 'deploy',
  authType: 'password',
  isFavorite: false,
  tags: ['prod'],
  portForwards: [],
  credentialRef: { provider: 'vault', version: 2, kinds: ['password'] },
  credentialRefProblem: null,
  createdAt: 1,
  updatedAt: 2,
} as Host

beforeEach(async () => {
  await i18n.changeLanguage('en')
})

describe('W2 — Host details preview', () => {
  it('shows identity, storage and host key without connecting', async () => {
    const onConnect = vi.fn()
    render(
      <HostDetailsSheet
        host={host}
        groups={[]}
        onClose={vi.fn()}
        onConnect={onConnect}
        onEdit={vi.fn()}
      />,
    )

    expect(screen.getByText('web-1')).toBeTruthy()
    expect(screen.getByText('deploy@web-1.internal:22')).toBeTruthy()
    expect(screen.getByText(/Stored in vault/)).toBeTruthy()
    await waitFor(() =>
      expect(screen.getByText('SHA256:known-fingerprint')).toBeTruthy(),
    )
    expect(onConnect).not.toHaveBeenCalled()
  })

  it('connects only from the explicit button', () => {
    const onConnect = vi.fn()
    const onClose = vi.fn()
    render(
      <HostDetailsSheet
        host={host}
        groups={[]}
        onClose={onClose}
        onConnect={onConnect}
        onEdit={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByTestId('host-details-connect'))

    expect(onConnect).toHaveBeenCalledWith(host)
    expect(onClose).toHaveBeenCalled()
  })
})
