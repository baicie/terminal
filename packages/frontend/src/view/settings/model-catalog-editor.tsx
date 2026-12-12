import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type {
  ModelDefinitionPublic,
  ModelSource,
} from '@/service/database/provider-core'
import {
  deleteModelDefinition,
  upsertModelDefinition,
} from '@/service/database/provider-core'
import { ModelCatalogForm, blankModelDefinition } from './model-catalog-form'
import {
  ConfirmDeleteDialog,
  EmptyState,
  ErrorNotice,
} from './provider-shared'

const SOURCE_KEYS: Record<ModelSource, string> = {
  manual: 'settings.provider.catalog.source.manual',
  preset: 'settings.provider.catalog.source.preset',
  discovery: 'settings.provider.catalog.source.discovery',
  legacy: 'settings.provider.catalog.source.legacy',
}

export function ModelCatalogEditor({
  instanceId,
  models,
  onChanged,
}: {
  instanceId: string
  models: ModelDefinitionPublic[]
  onChanged(): Promise<void> | void
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<ModelDefinitionPublic | null>(null)
  const [deleteTarget, setDeleteTarget] =
    useState<ModelDefinitionPublic | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const save = async (definition: ModelDefinitionPublic) => {
    setBusy(true)
    setError(null)
    try {
      await upsertModelDefinition(definition)
      setDraft(null)
      await onChanged()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!deleteTarget) return
    setBusy(true)
    setError(null)
    try {
      await deleteModelDefinition(instanceId, deleteTarget.modelId)
      setDeleteTarget(null)
      if (draft?.modelId === deleteTarget.modelId) setDraft(null)
      await onChanged()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      {models.length === 0 && !draft ? (
        <EmptyState
          title={t('settings.provider.catalogEmpty')}
          hint={t('settings.provider.catalogEmptyHint')}
        />
      ) : null}

      {models.length > 0 ? (
        <ul className="space-y-2">
          {models.map(model => (
            <li
              key={model.modelId}
              className="flex items-center justify-between gap-3 rounded border p-2"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1">
                  <p className="truncate text-sm font-medium">
                    {model.displayName || model.modelId}
                  </p>
                  <Badge variant="outline">{t(SOURCE_KEYS[model.source])}</Badge>
                  {model.capabilities.reasoning ? (
                    <Badge variant="secondary">
                      {t('settings.provider.catalog.capability.reasoning')}
                    </Badge>
                  ) : null}
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  {model.modelId}
                  {model.contextWindow
                    ? ` · ${t('settings.provider.catalog.contextWindow')} ${model.contextWindow}`
                    : ''}
                  {model.maxOutputTokens
                    ? ` · ${t('settings.provider.catalog.maxOutputTokens')} ${model.maxOutputTokens}`
                    : ''}
                </p>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setDraft({ ...model })}
                >
                  {t('common.edit')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setDeleteTarget(model)}
                >
                  {t('common.delete')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {!draft ? (
        <Button
          id="provider-catalog-add"
          size="sm"
          onClick={() => setDraft(blankModelDefinition(instanceId))}
        >
          {t('settings.provider.catalog.add')}
        </Button>
      ) : (
        <ModelCatalogForm
          initial={draft}
          busy={busy}
          error={error}
          onSave={definition => void save(definition)}
          onCancel={() => {
            setDraft(null)
            setError(null)
          }}
        />
      )}

      {error && !draft ? (
        <ErrorNotice
          message={error}
          testId="provider-catalog-error"
        />
      ) : null}

      <ConfirmDeleteDialog
        open={deleteTarget !== null}
        title={t('settings.provider.catalog.deleteTitle')}
        description={t('settings.provider.catalog.deleteDescription', {
          model: deleteTarget?.modelId ?? '',
        })}
        onOpenChange={open => {
          if (!open) setDeleteTarget(null)
        }}
        onConfirm={() => void remove()}
      />
    </div>
  )
}
