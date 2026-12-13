import type {
  ProviderStatus,
  ReasoningLevel,
} from '@/service/database/provider-core'

export const PROVIDER_STATUS_KEYS: Record<ProviderStatus, string> = {
  unconfigured: 'settings.provider.status.unconfigured',
  ready: 'settings.provider.status.ready',
  'missing-credential': 'settings.provider.status.missing-credential',
  'damaged-credential-ref': 'settings.provider.status.damaged-credential-ref',
  'unsupported-protocol': 'settings.provider.status.unsupported-protocol',
  'endpoint-refused': 'settings.provider.status.endpoint-refused',
  testing: 'settings.provider.status.testing',
  reachable: 'settings.provider.status.reachable',
  unauthorized: 'settings.provider.status.unauthorized',
  forbidden: 'settings.provider.status.forbidden',
  'rate-limited': 'settings.provider.status.rate-limited',
  offline: 'settings.provider.status.offline',
  disabled: 'settings.provider.status.disabled',
}

export const REASONING_EFFORT_KEYS: Record<ReasoningLevel, string> = {
  off: 'settings.provider.effort.off',
  minimal: 'settings.provider.effort.minimal',
  low: 'settings.provider.effort.low',
  medium: 'settings.provider.effort.medium',
  high: 'settings.provider.effort.high',
  xhigh: 'settings.provider.effort.xhigh',
}

export function providerStatusKey(status: string): string {
  return (
    PROVIDER_STATUS_KEYS[status as ProviderStatus] ??
    'settings.provider.status.unknown'
  )
}

export function reasoningEffortKey(effort: ReasoningLevel): string {
  return REASONING_EFFORT_KEYS[effort]
}
