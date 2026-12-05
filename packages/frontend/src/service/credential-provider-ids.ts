/**
 * The provider ids a reference may name.
 *
 * Kept in their own module so the reference parser can classify a stored value
 * without importing a registry that (indirectly) depends on the parser. `vault` is
 * the only backend this build can resolve; the other names are recognised because a
 * future build may have written them, and "known but not in this build" needs a
 * different message from "unknown id".
 */

export const CREDENTIAL_PROVIDER_IDS = [
  'vault',
  'system-keychain',
  'windows-credential-manager',
  'secret-service',
] as const

export type ProviderId = (typeof CREDENTIAL_PROVIDER_IDS)[number]

export const IMPLEMENTED_PROVIDER_IDS = ['vault'] as const

export function isKnownProvider(value: unknown): value is ProviderId {
  return (
    typeof value === 'string' &&
    (CREDENTIAL_PROVIDER_IDS as readonly string[]).includes(value)
  )
}

export function isImplementedProvider(value: unknown): value is ProviderId {
  return (
    typeof value === 'string' &&
    (IMPLEMENTED_PROVIDER_IDS as readonly string[]).includes(value)
  )
}

/**
 * The OS provider this build can use on the current platform.
 *
 * Kept separate from `isImplementedProvider` (what the renderer itself can read).
 * OS providers are read in Rust; the renderer needs the id for status and display.
 */
export function currentPlatformProviderId(): ProviderId | null {
  if (typeof navigator === 'undefined') return null
  const agent = navigator.userAgent.toLowerCase()
  if (agent.includes('mac') || agent.includes('darwin'))
    return 'system-keychain'
  if (agent.includes('win')) return 'windows-credential-manager'
  if (agent.includes('linux')) return 'secret-service'
  return null
}
