import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { endpointHost, presetFor } from '@/features/ai/provider-presets'
import { providerStatusKey } from '@/features/ai/provider-status'
import type { ProviderInstancePublic } from '@/service/database/provider-core'

export function ProviderInstanceList({
  instances,
  selectedId,
  busy,
  onSelect,
  onEdit,
  onDelete,
}: {
  instances: ProviderInstancePublic[]
  selectedId: string | null
  busy: boolean
  onSelect(instanceId: string): void
  onEdit(instance: ProviderInstancePublic): void
  onDelete(instance: ProviderInstancePublic): void
}) {
  const { t } = useTranslation()

  return (
    <ul className="space-y-2">
      {instances.map(instance => (
        <li
          key={instance.id}
          className={`flex items-center justify-between gap-3 rounded border p-2 ${
            selectedId === instance.id ? 'border-primary' : ''
          }`}
        >
          <button
            type="button"
            className="min-w-0 flex-1 text-left"
            aria-pressed={selectedId === instance.id}
            onClick={() => onSelect(instance.id)}
          >
            <div className="flex flex-wrap items-center gap-1">
              <span className="truncate text-sm font-medium">
                {instance.name}
              </span>
              <Badge variant="outline">
                {presetFor(instance.presetId).displayName}
              </Badge>
              <Badge
                variant={instance.hasCredential ? 'secondary' : 'destructive'}
              >
                {instance.hasCredential
                  ? t('settings.provider.configured')
                  : t('settings.provider.missing')}
              </Badge>
              <Badge variant="outline">
                {t(providerStatusKey(instance.status))}
              </Badge>
            </div>
            <p className="truncate text-xs text-muted-foreground">
              {endpointHost(instance.baseUrl)} · {instance.protocol}
            </p>
          </button>
          <div className="flex shrink-0 gap-1">
            <Button
              size="sm"
              variant="outline"
              onClick={() => onEdit(instance)}
            >
              {t('common.edit')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => onDelete(instance)}
            >
              {t('common.delete')}
            </Button>
          </div>
        </li>
      ))}
    </ul>
  )
}
