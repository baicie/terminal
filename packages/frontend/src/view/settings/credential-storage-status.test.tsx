import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/locales'

const mocks = vi.hoisted(() => ({
  getStatuses: vi.fn(),
}))

vi.mock('@/service/credential-provider-status', () => ({
  getCredentialProviderStatuses: mocks.getStatuses,
}))

import { CredentialStorageStatus } from './credential-storage-status'

beforeEach(async () => {
  await i18n.changeLanguage('en')
  mocks.getStatuses.mockReset()
})

describe('C4 — credential storage status', () => {
  it('shows the real available state without exposing a secret', async () => {
    mocks.getStatuses.mockResolvedValue([
      { provider: 'system-keychain', state: 'available' },
    ])
    render(<CredentialStorageStatus />)

    expect(await screen.findByText('Available')).toBeTruthy()
    expect(
      screen.getByTestId('credential-storage-status').textContent,
    ).not.toMatch(/password|private key|api key/i)
  })

  it('shows locked/denied as distinct states with the provider reason', async () => {
    mocks.getStatuses.mockResolvedValue([
      {
        provider: 'system-keychain',
        state: 'locked',
        detail: 'The macOS Keychain returned error -25308.',
      },
    ])
    render(<CredentialStorageStatus />)

    expect(await screen.findByText('Locked')).toBeTruthy()
    expect(screen.getByText(/returned error/)).toBeTruthy()
  })

  it('renders unsupported when the backend command is absent', async () => {
    mocks.getStatuses.mockResolvedValue([])
    render(<CredentialStorageStatus />)

    expect((await screen.findAllByText('Not supported')).length).toBeGreaterThan(
      0,
    )
  })

  it('names the Windows provider without claiming macOS Keychain', async () => {
    mocks.getStatuses.mockResolvedValue([
      { provider: 'windows-credential-manager', state: 'available' },
    ])
    render(<CredentialStorageStatus />)

    expect(await screen.findByText('Available')).toBeTruthy()
    expect(screen.getByText('Windows Credential Manager')).toBeTruthy()
    expect(screen.queryByText('macOS Keychain')).toBeNull()
  })
})
