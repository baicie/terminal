import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { reasoningEffortKey } from '@/features/ai/provider-status'
import {
  deleteModelProfileV2,
  upsertModelProfileV2,
  type ModelDefinitionPublic,
  type ModelProfileV2Public,
  type ProviderInstancePublic,
} from '@/service/database/provider-core'
import { ModelProfileV2Form } from './model-profile-v2-form'
import {
  ConfirmDeleteDialog,
  EmptyState,
  ErrorNotice,
} from './provider-shared'
function blankProfile(
  instances: ProviderInstancePublic[],
  catalogs: Record<string, ModelDefinitionPublic[]>,
): ModelProfileV2Public {
  const first = instances[0]
  const model = first ? catalogs[first.id]?.[0] : undefined
  const now = Date.now()
  return {
    id: `profile-v2-${now}-${Math.random().toString(36).slice(2, 8)}`,
    name: '',
    providerInstanceId: first?.id ?? '',
    modelId: model?.modelId ?? '',
    reasoningEffort: null,
    temperature: null,
    maxOutputTokens: 1024,
    timeoutMs: 30_000,
    streaming: true,
    enabled: true,
    createdAt: now,
    updatedAt: now,
  }
}
export function ModelProfileV2Editor({
  instances,
  profiles,
  catalogs,
  onChanged,
}: {
  instances: ProviderInstancePublic[]
  profiles: ModelProfileV2Public[]
  catalogs: Record<string, ModelDefinitionPublic[]>
  onChanged(): Promise<void> | void
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<ModelProfileV2Public | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ModelProfileV2Public | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async (profile: ModelProfileV2Public) => {
    setBusy(true)
    setError(null)
    try {
      await upsertModelProfileV2(profile)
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
      await deleteModelProfileV2(deleteTarget.id)
      if (draft?.id === deleteTarget.id) setDraft(null)
      setDeleteTarget(null)
      await onChanged()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }
  if (instances.length === 0) {
    return (
      <EmptyState
        title={t('settings.provider.profilesNoInstance')}
        hint={t('settings.provider.profilesNoInstanceHint')}
      />
    )
  }
  return (
    <div className="space-y-3">
      {profiles.length === 0 && !draft ? (
        <EmptyState
          title={t('settings.provider.profilesEmpty')}
          hint={t('settings.provider.profilesEmptyHint')}
        />
      ) : null}
      {profiles.length > 0 ? (
        <ul className="space-y-2">
          {profiles.map(profile => {
            const instanceName =
              instances.find(candidate => candidate.id === profile.providerInstanceId)
                ?.name ?? profile.providerInstanceId
            const known = (catalogs[profile.providerInstanceId] ?? []).some(
              model => model.modelId === profile.modelId,
            )
            return (
              <li
                key={profile.id}
                className="flex items-center justify-between gap-3 rounded border p-2"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1">
                    <p className="truncate text-sm font-medium">
                      {profile.name}
                    </p>
                    <Badge variant={profile.enabled ? 'secondary' : 'outline'}>
                      {profile.enabled
                        ? t('settings.provider.enabled')
                        : t('settings.provider.disabled')}
                    </Badge>
                    {!known ? (
                      <Badge variant="outline">
                        {t('settings.provider.profile.capabilityUnknown')}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    {instanceName} · {profile.modelId}
                    {profile.reasoningEffort
                      ? ` · ${t(reasoningEffortKey(profile.reasoningEffort))}`
                      : ''}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setDraft({ ...profile })}
                  >
                    {t('common.edit')}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setDeleteTarget(profile)}
                  >
                    {t('common.delete')}
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      ) : null}
      {!draft ? (
        <Button
          id="provider-profile-add"
          size="sm"
          onClick={() => setDraft(blankProfile(instances, catalogs))}
        >
          {t('settings.provider.profile.add')}
        </Button>
      ) : (
        <ModelProfileV2Form
          initial={draft}
          instances={instances}
          catalogs={catalogs}
          busy={busy}
          error={error}
          onSave={profile => void save(profile)}
          onCancel={() => {
            setDraft(null)
            setError(null)
          }}
        />
      )}
      {error && !draft ? (
        <ErrorNotice message={error} testId="provider-profile-error" />
      ) : null}
      <ConfirmDeleteDialog
        open={deleteTarget !== null}
        title={t('settings.provider.profile.deleteTitle')}
        description={t('settings.provider.profile.deleteDescription', {
          name: deleteTarget?.name ?? '',
        })}
        onOpenChange={open => {
          if (!open) setDeleteTarget(null)
        }}
        onConfirm={() => void remove()}
      />
    </div>
  )
}
