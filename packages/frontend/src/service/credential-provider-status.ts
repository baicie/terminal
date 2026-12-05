import { invoke, isTauri } from '@tauri-apps/api/core'

export type CredentialProviderState =
  | 'available'
  | 'locked'
  | 'denied'
  | 'unavailable'
  | 'unsupported'

export interface CredentialProviderStatus {
  provider: string
  state: CredentialProviderState
  detail?: string
}

/**
 * Read-only OS credential-provider status.
 *
 * The backend command only probes, never creates or deletes an item and never
 * prompts. A build without the command is reported as an empty list, which the
 * settings panel renders as "unsupported" rather than as success.
 */
export async function getCredentialProviderStatuses(): Promise<
  CredentialProviderStatus[]
> {
  if (!isTauri()) return []
  try {
    return await invoke<CredentialProviderStatus[]>(
      'credential_provider_status',
    )
  } catch {
    return []
  }
}
