import { PROVIDER_PRESETS } from '@/features/ai/provider-presets'
import type { ProviderInstancePublic } from '@/service/database/provider-core'

export function blankProviderInstance(): ProviderInstancePublic {
  const preset = PROVIDER_PRESETS[0]
  const now = Date.now()
  return {
    id: `provider-${now}-${Math.random().toString(36).slice(2, 8)}`,
    presetId: preset.id,
    name: '',
    protocol: preset.protocol,
    baseUrl: preset.defaultBaseUrl,
    authMethod: preset.authMethods[0],
    hasCredential: false,
    credentialState: 'none',
    enabled: true,
    allowPlaintextLoopback: false,
    status: 'unconfigured',
    statusDetail: null,
    lastTestedAt: null,
    createdAt: now,
    updatedAt: now,
  }
}
