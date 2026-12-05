import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CredentialModelMigration } from './credential-model-migration'

const mocks = vi.hoisted(() => ({
  migrate: vi.fn(async () => ({
    operationId: 'op',
    outcome: 'completed',
    stage: 'complete',
    targetProvider: 'system-keychain',
    targetVersion: 2,
    retryable: false,
  })),
  profiles: vi.fn(async () => [] as unknown[]),
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock('@/service/credential-provider-migration', async importOriginal => ({
  ...(await importOriginal<Record<string, unknown>>()),
  migrateCredentialResource: mocks.migrate,
}))

vi.mock('@/service/database/ai-profiles', async importOriginal => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return { ...actual, listModelProfiles: mocks.profiles }
})

vi.mock('sonner', () => ({
  toast: mocks.toast,
}))

function profile(id: string, secretRef: string) {
  return {
    id,
    name: id,
    provider: 'openai-compatible',
    endpoint: 'https://api.example.test/v1',
    modelId: 'model',
    temperature: null,
    maxOutputTokens: 64,
    timeoutMs: 5_000,
    streaming: true,
    secretRef,
    enabled: true,
    createdAt: 0,
    updatedAt: 0,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.profiles.mockResolvedValue([
    profile('p-1', '{"kinds":["password"],"provider":"vault","version":1}'),
  ])
})

describe('C7 — explicit model key migration', () => {
  it('shows the vault count and migrates with a stable operation id', async () => {
    render(<CredentialModelMigration provider="system-keychain" />)

    const open = await screen.findByTestId('credential-model-migrate')
    fireEvent.click(open)
    expect(screen.getByText(/1 model API key/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Move keys' }))

    await waitFor(() =>
      expect(mocks.migrate).toHaveBeenCalledWith(
        expect.objectContaining({
          operationId: expect.stringMatching(/^model:p-1:[a-f0-9-]{36}$/),
          resourceType: 'model',
          resourceId: 'p-1',
          targetProvider: 'system-keychain',
        }),
      ),
    )
    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenCalledWith(
        'Moved 1 model key(s).',
      ),
    )
  })

  it('counts a conflict as failed and keeps it in the vault list', async () => {
    mocks.migrate.mockResolvedValueOnce({
      operationId: 'op',
      outcome: 'conflict',
      stage: 'conflict',
      targetProvider: 'system-keychain',
      targetVersion: 2,
      retryable: true,
    })
    render(<CredentialModelMigration provider="system-keychain" />)

    fireEvent.click(await screen.findByTestId('credential-model-migrate'))
    fireEvent.click(screen.getByRole('button', { name: 'Move keys' }))

    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith(
        'Moved 0 key(s); 1 failed. Retry to resume.',
      ),
    )
    expect(mocks.toast.success).not.toHaveBeenCalled()
  })
})
