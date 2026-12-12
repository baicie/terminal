import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type {
  ModelDefinitionPublic,
  ReasoningEffort,
} from '@/service/database/provider-core'
import { ModelCapabilitiesFields } from './model-capabilities-fields'
import { ErrorNotice } from './provider-shared'

export function blankModelDefinition(
  instanceId: string,
): ModelDefinitionPublic {
  return {
    providerInstanceId: instanceId,
    modelId: '',
    displayName: null,
    source: 'manual',
    contextWindow: null,
    maxOutputTokens: null,
    capabilities: {
      textInput: true,
      textOutput: true,
      streaming: true,
      reasoning: false,
      toolCalling: false,
      structuredOutput: false,
      vision: false,
      audio: false,
      embeddings: false,
      maxContextTokens: null,
    },
    reasoningEfforts: [],
    deprecatedAt: null,
    observedAt: Date.now(),
  }
}

function parseOptionalNumber(value: string): number | null {
  if (!value.trim()) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function ModelCatalogForm({
  initial,
  busy,
  error,
  onSave,
  onCancel,
}: {
  initial: ModelDefinitionPublic
  busy: boolean
  error: string | null
  onSave(definition: ModelDefinitionPublic): void
  onCancel(): void
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<ModelDefinitionPublic>({ ...initial })
  const [problem, setProblem] = useState<string | null>(null)

  const update = (patch: Partial<ModelDefinitionPublic>) => {
    setDraft(current => ({ ...current, ...patch }))
    setProblem(null)
  }

  const setReasoningEfforts = (reasoningEfforts: ReasoningEffort[]) =>
    update({ reasoningEfforts })

  const save = () => {
    if (!draft.modelId.trim()) {
      setProblem(t('settings.provider.catalog.modelIdRequired'))
      return
    }
    if (
      draft.contextWindow !== null &&
      (!Number.isInteger(draft.contextWindow) || draft.contextWindow <= 0)
    ) {
      setProblem(t('settings.provider.catalog.contextInvalid'))
      return
    }
    if (
      draft.maxOutputTokens !== null &&
      (!Number.isInteger(draft.maxOutputTokens) ||
        draft.maxOutputTokens <= 0 ||
        (draft.contextWindow !== null &&
          draft.maxOutputTokens > draft.contextWindow))
    ) {
      setProblem(t('settings.provider.catalog.maxOutputInvalid'))
      return
    }
    onSave({
      ...draft,
      modelId: draft.modelId.trim(),
      displayName: draft.displayName?.trim() || null,
      source: initial.source === 'manual' ? 'manual' : initial.source,
      capabilities: {
        ...draft.capabilities,
        maxContextTokens: draft.contextWindow,
      },
      observedAt: Date.now(),
    })
  }

  return (
    <div className="space-y-3 rounded border p-3">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Label htmlFor="catalog-model-id">
            {t('settings.provider.catalog.modelId')}
          </Label>
          <Badge variant="outline">
            {t('settings.provider.catalog.source.manual')}
          </Badge>
        </div>
        <Input
          id="catalog-model-id"
          value={draft.modelId}
          disabled={Boolean(initial.modelId)}
          placeholder={t('settings.provider.catalog.modelIdPlaceholder')}
          onChange={event => update({ modelId: event.target.value })}
        />
      </div>

      <div className="space-y-1">
        <Label htmlFor="catalog-display-name">
          {t('settings.provider.catalog.displayName')}
        </Label>
        <Input
          id="catalog-display-name"
          value={draft.displayName ?? ''}
          placeholder={t('settings.provider.catalog.displayNamePlaceholder')}
          onChange={event => update({ displayName: event.target.value })}
        />
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="catalog-context-window">
            {t('settings.provider.catalog.contextWindow')}
          </Label>
          <Input
            id="catalog-context-window"
            type="number"
            min={1}
            value={draft.contextWindow ?? ''}
            placeholder={t(
              'settings.provider.catalog.contextWindowPlaceholder',
            )}
            onChange={event =>
              update({
                contextWindow: parseOptionalNumber(event.target.value),
              })
            }
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="catalog-max-output">
            {t('settings.provider.catalog.maxOutputTokens')}
          </Label>
          <Input
            id="catalog-max-output"
            type="number"
            min={1}
            value={draft.maxOutputTokens ?? ''}
            placeholder={t(
              'settings.provider.catalog.maxOutputTokensPlaceholder',
            )}
            onChange={event =>
              update({
                maxOutputTokens: parseOptionalNumber(event.target.value),
              })
            }
          />
        </div>
      </div>

      <ModelCapabilitiesFields
        capabilities={draft.capabilities}
        reasoningEfforts={draft.reasoningEfforts}
        onCapabilitiesChange={capabilities => update({ capabilities })}
        onReasoningEffortsChange={setReasoningEfforts}
      />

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
