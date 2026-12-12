import type { TFunction } from 'i18next'
import { checkEndpoint } from '@/features/ai/model-profile'

/** User-facing endpoint validation shared by the provider editor and tests. */
export function providerEndpointProblem(
  baseUrl: string,
  t: TFunction,
): string | null {
  if (!baseUrl.trim()) return t('settings.provider.instance.endpointInvalid')
  const verdict = checkEndpoint(baseUrl)
  if (verdict.ok) return null
  if (verdict.reason === 'not-a-url') {
    return t('settings.provider.instance.endpointInvalid')
  }
  if (verdict.reason === 'plaintext-remote') {
    return t('settings.provider.instance.endpointPlaintext')
  }
  return t('settings.provider.instance.endpointScheme')
}
