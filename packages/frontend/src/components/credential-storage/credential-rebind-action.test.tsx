import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CredentialRebindAction } from './credential-rebind-action'

const mocks = vi.hoisted(() => ({
  statuses: vi.fn(async () => [
    { provider: 'system-keychain', state: 'available' },
  ]),
  migrate: vi.fn(async () => ({
    operationId: 'op',
    outcome: 'completed',
    stage: 'complete',
    targetProvider: 'system-keychain',
    targetVersion: 2,
    retryable: false,
  })),
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock('@/service/credential-provider-status', () => ({
  getCredentialProviderStatuses: mocks.statuses,
}))
vi.mock('@/service/credential-provider-migration', async importOriginal => ({
  ...(await importOriginal<Record<string, unknown>>()),
  migrateCredentialResource: mocks.migrate,
}))
vi.mock('sonner', () => ({
  toast: mocks.toast,
}))

beforeEach(() => {
  vi.clearAllMocks()
})

describe('C7 — per-resource rebind', () => {
  it('moves a vault host to the available device provider', async () => {
    const onMigrated = vi.fn()
    render(
      <CredentialRebindAction
        resourceType="host"
        resourceId="host-1"
        currentProvider="vault"
        onMigrated={onMigrated}
      />,
    )

    fireEvent.click(
      await screen.findByRole('button', { name: 'Move to this device' }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Move credential' }))

    await waitFor(() =>
      expect(mocks.migrate).toHaveBeenCalledWith(
        expect.objectContaining({
          operationId: expect.stringMatching(/^host:host-1:[a-f0-9-]{36}$/),
          resourceType: 'host',
          resourceId: 'host-1',
          targetProvider: 'system-keychain',
        }),
      ),
    )
    await waitFor(() => expect(onMigrated).toHaveBeenCalledOnce())
    expect(mocks.toast.success).toHaveBeenCalledWith(
      'Credential moved to macOS Keychain.',
    )
  })

  it('does not report success when the owner changed during migration', async () => {
    const onMigrated = vi.fn()
    mocks.migrate.mockResolvedValueOnce({
      operationId: 'op',
      outcome: 'conflict',
      stage: 'conflict',
      targetProvider: 'system-keychain',
      targetVersion: 2,
      retryable: true,
    })
    render(
      <CredentialRebindAction
        resourceType="host"
        resourceId="host-1"
        currentProvider="vault"
        onMigrated={onMigrated}
      />,
    )

    fireEvent.click(
      await screen.findByRole('button', { name: 'Move to this device' }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Move credential' }))

    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith(
        'The credential changed during migration. Nothing was moved.',
        {
          description:
            'The migration journal was kept so a retry can resume.',
        },
      ),
    )
    expect(mocks.toast.success).not.toHaveBeenCalled()
    expect(onMigrated).not.toHaveBeenCalled()
  })
})
