import type {
  ApiProtocol,
  AuthMethod,
} from '@/service/database/provider-core'

/** UI metadata for the built-in provider presets. Secrets never live here. */
export interface ProviderPreset {
  id: string
  displayName: string
  defaultBaseUrl: string
  authMethods: readonly AuthMethod[]
  protocol: ApiProtocol
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'openai',
    displayName: 'OpenAI',
    defaultBaseUrl: 'https://api.openai.com/v1',
    authMethods: ['api-key'],
    protocol: 'openai-chat-completions',
  },
  {
    id: 'deepseek',
    displayName: 'DeepSeek',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    authMethods: ['api-key'],
    protocol: 'openai-chat-completions',
  },
  {
    id: 'custom-openai-compatible',
    displayName: 'Custom OpenAI-compatible',
    defaultBaseUrl: '',
    authMethods: ['none', 'api-key'],
    protocol: 'openai-chat-completions',
  },
  {
    id: 'local-openai-compatible',
    displayName: 'Local OpenAI-compatible',
    defaultBaseUrl: 'http://127.0.0.1:11434/v1',
    authMethods: ['none', 'api-key'],
    protocol: 'openai-chat-completions',
  },
] as const

export function presetFor(presetId: string): ProviderPreset {
  return (
    PROVIDER_PRESETS.find(preset => preset.id === presetId) ?? {
      id: presetId,
      displayName: presetId,
      defaultBaseUrl: '',
      authMethods: ['api-key'],
      protocol: 'openai-chat-completions',
    }
  )
}

export function isKnownPreset(presetId: string): boolean {
  return PROVIDER_PRESETS.some(preset => preset.id === presetId)
}

/** Scheme, host and port only: paths and query values can carry secrets. */
export function endpointHost(baseUrl: string): string {
  try {
    return new URL(baseUrl).host
  } catch {
    return baseUrl
  }
}
