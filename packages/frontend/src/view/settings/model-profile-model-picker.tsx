import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { reasoningEffortKey } from '@/features/ai/provider-status'
import {
  REASONING_EFFORTS,
  type ModelProfileV2Public,
  type ProviderInstancePublic,
  type ModelDefinitionPublic,
  type ReasoningEffort,
} from '@/service/database/provider-core'
type ModelMode = 'catalog' | 'manual'
export function ModelProfileModelPicker({
  draft,
  instances,
  catalogs,
  onChange,
}: {
  draft: ModelProfileV2Public
  instances: ProviderInstancePublic[]
  catalogs: Record<string, ModelDefinitionPublic[]>
  onChange(patch: Partial<ModelProfileV2Public>): void
}) {
  const { t } = useTranslation()
  const catalog = catalogs[draft.providerInstanceId] ?? []
  const initialMode: ModelMode = catalog.some(
    model => model.modelId === draft.modelId,
  )
    ? 'catalog'
    : 'manual'
  const [mode, setMode] = useState<ModelMode>(initialMode)
  const selectedModel =
    mode === 'catalog'
      ? catalog.find(model => model.modelId === draft.modelId)
      : undefined
  const supportsReasoning = selectedModel?.capabilities.reasoning === true
  const efforts = selectedModel?.reasoningEfforts.length
    ? selectedModel.reasoningEfforts
    : REASONING_EFFORTS
  const chooseInstance = (instanceId: string) => {
    const nextCatalog = catalogs[instanceId] ?? []
    setMode(nextCatalog.length > 0 ? 'catalog' : 'manual')
    onChange({
      providerInstanceId: instanceId,
      modelId: nextCatalog[0]?.modelId ?? '',
      reasoningEffort: null,
    })
  }
  const chooseCatalog = () => {
    setMode('catalog')
    const first = catalog[0]
    onChange({
      modelId: first?.modelId ?? '',
      reasoningEffort: first?.capabilities.reasoning
        ? draft.reasoningEffort
        : null,
    })
  }
  const chooseManual = () => {
    setMode('manual')
    onChange({ modelId: '', reasoningEffort: null })
  }
  const chooseModel = (modelId: string) => {
    const model = catalog.find(candidate => candidate.modelId === modelId)
    onChange({
      modelId,
      reasoningEffort: model?.capabilities.reasoning
        ? draft.reasoningEffort
        : null,
    })
  }
  return (
    <>
      <div className="space-y-1">
        <Label htmlFor="profile-instance">
          {t('settings.provider.profile.instance')}
        </Label>
        <Select value={draft.providerInstanceId} onValueChange={chooseInstance}>
          <SelectTrigger id="profile-instance" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {instances.map(instance => (
              <SelectItem key={instance.id} value={instance.id}>
                {instance.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label>{t('settings.provider.profile.model')}</Label>
        <div className="flex flex-wrap gap-1">
          <Button
            type="button"
            size="sm"
            variant={mode === 'catalog' ? 'default' : 'outline'}
            disabled={catalog.length === 0}
            onClick={chooseCatalog}
          >
            {t('settings.provider.profile.modelFromCatalog')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={mode === 'manual' ? 'default' : 'outline'}
            onClick={chooseManual}
          >
            {t('settings.provider.profile.modelManual')}
          </Button>
        </div>
        {mode === 'catalog' ? (
          catalog.length > 0 ? (
            <Select value={draft.modelId} onValueChange={chooseModel}>
              <SelectTrigger className="w-full" aria-label={t('settings.provider.profile.model')}>
                <SelectValue
                  placeholder={t('settings.provider.profile.selectModel')}
                />
              </SelectTrigger>
              <SelectContent>
                {catalog.map(model => (
                  <SelectItem key={model.modelId} value={model.modelId}>
                    {model.displayName || model.modelId}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t('settings.provider.profile.noModels')}
            </p>
          )
        ) : (
          <Input
            id="profile-manual-model"
            value={draft.modelId}
            placeholder={t(
              'settings.provider.profile.manualModelIdPlaceholder',
            )}
            onChange={event =>
              onChange({ modelId: event.target.value, reasoningEffort: null })
            }
          />
        )}
      </div>
      <div className="space-y-1">
        <Label htmlFor="profile-reasoning">
          {t('settings.provider.profile.reasoningEffort')}
        </Label>
        <Select
          value={draft.reasoningEffort ?? '__default__'}
          onValueChange={value =>
            onChange({
              reasoningEffort:
                value === '__default__' ? null : (value as ReasoningEffort),
            })
          }
          disabled={!supportsReasoning}
        >
          <SelectTrigger id="profile-reasoning" className="w-full">
            <SelectValue
              placeholder={t('settings.provider.profile.reasoningDefault')}
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__default__">
              {t('settings.provider.profile.reasoningDefault')}
            </SelectItem>
            {efforts.map(effort => (
              <SelectItem key={effort} value={effort}>
                {t(reasoningEffortKey(effort))}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {mode === 'manual'
            ? t('settings.provider.profile.reasoningUnknown')
            : supportsReasoning
              ? t('settings.provider.profile.reasoningAvailable')
              : t('settings.provider.profile.reasoningUnsupported')}
        </p>
      </div>
    </>
  )
}
