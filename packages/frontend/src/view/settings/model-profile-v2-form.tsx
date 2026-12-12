import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { PROFILE_LIMITS } from '@/features/ai/model-profile'
import type {
  ModelDefinitionPublic,
  ModelProfileV2Public,
  ProviderInstancePublic,
} from '@/service/database/provider-core'
import { ModelProfileModelPicker } from './model-profile-model-picker'
import { ErrorNotice } from './provider-shared'

export function ModelProfileV2Form({
  initial,
  instances,
  catalogs,
  busy,
  error,
  onSave,
  onCancel,
}: {
  initial: ModelProfileV2Public
  instances: ProviderInstancePublic[]
  catalogs: Record<string, ModelDefinitionPublic[]>
  busy: boolean
  error: string | null
  onSave(profile: ModelProfileV2Public): void
  onCancel(): void
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<ModelProfileV2Public>({ ...initial })
  const [problem, setProblem] = useState<string | null>(null)
  const catalog = catalogs[draft.providerInstanceId] ?? []
  const selectedModel = catalog.find(model => model.modelId === draft.modelId)
  const reasoningAllowed = selectedModel?.capabilities.reasoning === true
  const update = (patch: Partial<ModelProfileV2Public>) => {
    setDraft(current => ({ ...current, ...patch }))
    setProblem(null)
  }
  const save = () => {
    const name = draft.name.trim()
    if (!name || name.length > PROFILE_LIMITS.nameLength.max) {
      setProblem(t('settings.provider.profile.nameRequired'))
      return
    }
    if (!draft.providerInstanceId) {
      setProblem(t('settings.provider.profile.instanceRequired'))
      return
    }
    if (
      !draft.modelId.trim() ||
      draft.modelId.trim().length > PROFILE_LIMITS.modelIdLength.max
    ) {
      setProblem(t('settings.provider.profile.modelRequired'))
      return
    }
    if (
      !Number.isInteger(draft.maxOutputTokens) ||
      draft.maxOutputTokens < PROFILE_LIMITS.maxOutputTokens.min ||
      draft.maxOutputTokens > PROFILE_LIMITS.maxOutputTokens.max
    ) {
      setProblem(t('settings.provider.profile.maxOutputInvalid'))
      return
    }
    if (
      !Number.isInteger(draft.timeoutMs) ||
      draft.timeoutMs < PROFILE_LIMITS.timeoutMs.min ||
      draft.timeoutMs > PROFILE_LIMITS.timeoutMs.max
    ) {
      setProblem(t('settings.provider.profile.timeoutInvalid'))
      return
    }
    if (
      draft.temperature !== null &&
      (!Number.isFinite(draft.temperature) ||
        draft.temperature < PROFILE_LIMITS.temperature.min ||
        draft.temperature > PROFILE_LIMITS.temperature.max)
    ) {
      setProblem(t('settings.provider.profile.temperatureInvalid'))
      return
    }
    onSave({
      ...draft,
      name,
      modelId: draft.modelId.trim(),
      reasoningEffort: reasoningAllowed ? draft.reasoningEffort : null,
      temperature: draft.temperature,
    })
  }
  return (
    <div className="space-y-3 rounded border p-3">
      <div className="space-y-1">
        <Label htmlFor="profile-name">{t('settings.provider.profile.name')}</Label>
        <Input
          id="profile-name"
          value={draft.name}
          placeholder={t('settings.provider.profile.namePlaceholder')}
          onChange={event => update({ name: event.target.value })}
        />
      </div>
      <ModelProfileModelPicker
        draft={draft}
        instances={instances}
        catalogs={catalogs}
        onChange={update}
      />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="profile-temperature">
            {t('settings.provider.profile.temperature')}
          </Label>
          <Input
            id="profile-temperature"
            type="number"
            min={PROFILE_LIMITS.temperature.min}
            max={PROFILE_LIMITS.temperature.max}
            step="0.1"
            value={draft.temperature ?? ''}
            placeholder={t('settings.provider.profile.temperatureHint')}
            onChange={event =>
              update({
                temperature: event.target.value.trim()
                  ? Number(event.target.value)
                  : null,
              })
            }
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="profile-max-output">
            {t('settings.provider.profile.maxOutputTokens')}
          </Label>
          <Input
            id="profile-max-output"
            type="number"
            min={PROFILE_LIMITS.maxOutputTokens.min}
            max={PROFILE_LIMITS.maxOutputTokens.max}
            value={draft.maxOutputTokens}
            onChange={event =>
              update({ maxOutputTokens: Number(event.target.value) })
            }
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="profile-timeout">
            {t('settings.provider.profile.timeout')}
          </Label>
          <Input
            id="profile-timeout"
            type="number"
            min={PROFILE_LIMITS.timeoutMs.min}
            max={PROFILE_LIMITS.timeoutMs.max}
            value={draft.timeoutMs}
            onChange={event =>
              update({ timeoutMs: Number(event.target.value) })
            }
          />
        </div>
      </div>
      <div className="flex flex-wrap gap-4">
        <div className="flex items-center gap-2">
          <Switch
            id="profile-streaming"
            checked={draft.streaming}
            onCheckedChange={streaming => update({ streaming })}
          />
          <Label htmlFor="profile-streaming">
            {t('settings.provider.profile.streaming')}
          </Label>
        </div>
        <div className="flex items-center gap-2">
          <Switch
            id="profile-enabled"
            checked={draft.enabled}
            onCheckedChange={enabled => update({ enabled })}
          />
          <Label htmlFor="profile-enabled">
            {t('settings.provider.profile.enabled')}
          </Label>
        </div>
      </div>
      {problem ? <ErrorNotice message={problem} /> : null}
      {error ? <ErrorNotice message={error} /> : null}
      <div className="flex gap-2">
        <Button size="sm" onClick={save} disabled={busy}>
          {t('common.save')}
        </Button>
        <Button size="sm" variant="outline" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
    </div>
  )
}
