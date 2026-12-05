import { invoke } from '@tauri-apps/api/core'
import { generateId } from '@/utils/id'

export type MigrationResourceType = 'host' | 'ssh-key' | 'model'

export type CredentialMigrationOutcome =
  | 'completed'
  | 'already-complete'
  | 'conflict'

export interface CredentialProviderMigrationResult {
  operationId: string
  outcome: CredentialMigrationOutcome
  stage: string
  targetProvider: string
  targetVersion: number
  retryable: boolean
}

/**
 * The operation id for one user-initiated migration.
 *
 * It must be stable across retries of *that* action and different for a later,
 * unrelated action. A resource-only id (or resource+target) makes the second
 * direction look like a retry of the first and leaves no way to migrate back
 * without a deliberate new operation. Callers create this once per action.
 */
export function newCredentialMigrationOperationId(
  resourceType: MigrationResourceType,
  resourceId: string,
): string {
  return `${resourceType}:${resourceId}:${generateId()}`
}

export function isCredentialMigrationSuccess(
  result: CredentialProviderMigrationResult,
): boolean {
  return result.outcome === 'completed' || result.outcome === 'already-complete'
}

/**
 * Explicitly move one resource's credential from the vault to a system provider.
 *
 * Only ids cross IPC. Rust reads the source secret, writes and verifies the target,
 * and switches the owner row in one journaled operation.
 */
export async function migrateCredentialResource(input: {
  operationId: string
  resourceType: MigrationResourceType
  resourceId: string
  targetProvider: string
}): Promise<CredentialProviderMigrationResult> {
  return invoke<CredentialProviderMigrationResult>(
    'credential_migrate_resource',
    { request: input },
  )
}
