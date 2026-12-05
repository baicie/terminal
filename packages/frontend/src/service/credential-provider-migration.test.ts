import { describe, expect, it, vi } from 'vitest'
import {
  isCredentialMigrationSuccess,
  newCredentialMigrationOperationId,
} from './credential-provider-migration'

describe('credential migration identity', () => {
  it('uses completed and already-complete as the only success outcomes', () => {
    const base = {
      operationId: 'op',
      stage: 'complete',
      targetProvider: 'system-keychain',
      targetVersion: 2,
      retryable: false,
    }
    expect(
      isCredentialMigrationSuccess({ ...base, outcome: 'completed' }),
    ).toBe(true)
    expect(
      isCredentialMigrationSuccess({ ...base, outcome: 'already-complete' }),
    ).toBe(true)
    expect(
      isCredentialMigrationSuccess({
        ...base,
        outcome: 'conflict',
        retryable: true,
      }),
    ).toBe(false)
  })

  it('creates a new operation for each explicit action', () => {
    vi.spyOn(globalThis.crypto, 'randomUUID')
      .mockReturnValueOnce('00000000-0000-4000-8000-000000000001')
      .mockReturnValueOnce('00000000-0000-4000-8000-000000000002')
    const first = newCredentialMigrationOperationId('host', 'h-1')
    const second = newCredentialMigrationOperationId('host', 'h-1')
    expect(first).not.toBe(second)
    expect(first).toBe('host:h-1:00000000-0000-4000-8000-000000000001')
    expect(second).toBe('host:h-1:00000000-0000-4000-8000-000000000002')
    vi.restoreAllMocks()
  })
})
