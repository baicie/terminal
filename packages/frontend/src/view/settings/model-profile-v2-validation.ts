import type { TFunction } from 'i18next'
import { PROFILE_LIMITS } from '@/features/ai/model-profile'
import type { ModelProfileV2Public } from '@/service/database/provider-core'

/** Validate the public v2 profile fields before writing them. */
export function modelProfileV2Problem(
  draft: ModelProfileV2Public,
  t: TFunction,
): string | null {
  const name = draft.name.trim()
  if (!name || name.length > PROFILE_LIMITS.nameLength.max) {
    return t('settings.provider.profile.nameRequired')
  }
  if (!draft.providerInstanceId) {
    return t('settings.provider.profile.instanceRequired')
  }
  if (
    !draft.modelId.trim() ||
    draft.modelId.trim().length > PROFILE_LIMITS.modelIdLength.max
  ) {
    return t('settings.provider.profile.modelRequired')
  }
  if (
    !Number.isInteger(draft.maxOutputTokens) ||
    draft.maxOutputTokens < PROFILE_LIMITS.maxOutputTokens.min ||
    draft.maxOutputTokens > PROFILE_LIMITS.maxOutputTokens.max
  ) {
    return t('settings.provider.profile.maxOutputInvalid')
  }
  if (
    !Number.isInteger(draft.timeoutMs) ||
    draft.timeoutMs < PROFILE_LIMITS.timeoutMs.min ||
    draft.timeoutMs > PROFILE_LIMITS.timeoutMs.max
  ) {
    return t('settings.provider.profile.timeoutInvalid')
  }
  if (
    draft.temperature !== null &&
    (!Number.isFinite(draft.temperature) ||
      draft.temperature < PROFILE_LIMITS.temperature.min ||
      draft.temperature > PROFILE_LIMITS.temperature.max)
  ) {
    return t('settings.provider.profile.temperatureInvalid')
  }
  return null
}
