import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { ModelCatalogEditor } from './model-catalog-editor'
import { ModelProfileV2Editor } from './model-profile-v2-editor'
import { ProviderInstanceEditor } from './provider-instance-editor'
import { ProviderInstanceList } from './provider-instance-list'
import {
  ConfirmDeleteDialog,
  EmptyState,
  ErrorNotice,
  SectionHeading,
} from './provider-shared'
import { useProviderSettings } from './use-provider-settings'

export function ProviderSettings({
  onChanged,
}: {
  onChanged(): Promise<void> | void
}) {
  const { t } = useTranslation()
  const state = useProviderSettings(onChanged)
  const {
    instances,
    catalogs,
    profiles,
    selectedId,
    status,
    error,
    editing,
    deleteTarget,
    deleteError,
    busy,
  } = state

  if (status === 'loading') {
    return (
      <div className="flex justify-center p-6">
        <Loader2
          className="size-6 animate-spin text-muted-foreground"
          aria-label={t('settings.provider.loading')}
        />
      </div>
    )
  }

  if (status === 'error') {
    return (
      <div className="space-y-2">
        <ErrorNotice message={error ?? t('settings.provider.loadFailed')} />
        <Button
          size="sm"
          variant="outline"
          onClick={() => void state.load(null, true)}
        >
          {t('common.retry')}
        </Button>
      </div>
    )
  }

  const editingInstance = editing && editing !== 'new' ? editing : null
  const selectedModels = selectedId ? (catalogs[selectedId] ?? []) : []
  const deleteMessage =
    deleteError && /still referenced/i.test(deleteError)
      ? t('settings.provider.instance.deleteInUse')
      : deleteError

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <SectionHeading
          title={t('settings.provider.instancesTitle')}
          description={t('settings.provider.instancesDescription')}
          action={
            <Button size="sm" onClick={() => state.setEditing('new')}>
              {t('settings.provider.addInstance')}
            </Button>
          }
        />

        {editing !== null ? (
          <ProviderInstanceEditor
            key={editingInstance?.id ?? 'new'}
            instance={editingInstance}
            models={
              editingInstance
                ? (catalogs[editingInstance.id] ?? [])
                : []
            }
            onSaved={instanceId => void state.savedInstance(instanceId)}
            onRefresh={() => state.changed()}
            onCancel={() => state.setEditing(null)}
          />
        ) : null}

        {instances.length === 0 ? (
          <EmptyState
            title={t('settings.provider.instancesEmpty')}
            hint={t('settings.provider.instancesEmptyHint')}
          />
        ) : (
          <ProviderInstanceList
            instances={instances}
            selectedId={selectedId}
            busy={busy}
            onSelect={state.select}
            onEdit={state.setEditing}
            onDelete={state.setDeleteTarget}
          />
        )}
        {deleteMessage ? <ErrorNotice message={deleteMessage} /> : null}
      </section>

      <section className="space-y-3">
        <SectionHeading
          title={t('settings.provider.catalogTitle')}
          description={t('settings.provider.catalogDescription')}
        />
        {selectedId ? (
          <ModelCatalogEditor
            key={selectedId}
            instanceId={selectedId}
            models={selectedModels}
            onChanged={state.changed}
          />
        ) : (
          <EmptyState
            title={t('settings.provider.catalogNoInstance')}
            hint={t('settings.provider.catalogNoInstanceHint')}
          />
        )}
      </section>

      <section className="space-y-3">
        <SectionHeading
          title={t('settings.provider.profilesTitle')}
          description={t('settings.provider.profilesDescription')}
        />
        <ModelProfileV2Editor
          instances={instances}
          profiles={profiles}
          catalogs={catalogs}
          onChanged={state.changed}
        />
      </section>

      <ConfirmDeleteDialog
        open={deleteTarget !== null}
        title={t('settings.provider.instance.deleteTitle')}
        description={t('settings.provider.instance.deleteDescription', {
          name: deleteTarget?.name ?? '',
        })}
        onOpenChange={open => {
          if (!open) state.setDeleteTarget(null)
        }}
        onConfirm={() => void state.removeInstance()}
      />
    </div>
  )
}
