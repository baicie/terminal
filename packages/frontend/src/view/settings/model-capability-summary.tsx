import { Badge } from '@/components/ui/badge'
import { useTranslation } from 'react-i18next'
import type { CapabilitySnapshot } from '@/features/ai/model-capabilities'

export function ModelCapabilitySummary({
  snapshot,
}: {
  snapshot: CapabilitySnapshot
}) {
  const { t } = useTranslation()
  const sourceKey =
    snapshot.source === 'user-override'
      ? 'settings.provider.capability.source.user-override'
      : snapshot.source === 'unknown'
        ? 'settings.provider.capability.source.unknown'
        : 'settings.provider.capability.source.catalog'
  const badges = [
    ['streaming', snapshot.capabilities.streaming, 'settings.provider.catalog.capability.streaming'],
    ['tools', snapshot.capabilities.toolCalling, 'settings.provider.catalog.capability.toolCalling'],
    ['structured', snapshot.capabilities.structuredOutput, 'settings.provider.catalog.capability.structuredOutput'],
    ['vision', snapshot.capabilities.vision, 'settings.provider.catalog.capability.vision'],
    ['reasoning', snapshot.capabilities.reasoning, 'settings.provider.catalog.capability.reasoning'],
  ].filter(([, supported]) => supported)

  return (
    <div
      className="space-y-1 rounded border border-border/60 bg-secondary/20 p-1.5 text-[10px]"
      data-testid="model-capability-summary"
    >
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-muted-foreground">
          {t('settings.provider.capability.title')}
        </span>
        {snapshot.status === 'unknown' ? (
          <Badge variant="outline">
            {t('settings.provider.capability.unknown')}
          </Badge>
        ) : (
          badges.map(([key, , label]) => (
            <Badge key={String(key)} variant="secondary">
              {t(String(label))}
            </Badge>
          ))
        )}
        {snapshot.contextWindow !== null ? (
          <Badge variant="outline">
            {t('settings.provider.capability.context', {
              tokens: snapshot.contextWindow,
            })}
          </Badge>
        ) : null}
      </div>
      <p className="text-muted-foreground">
        {t('settings.provider.capability.source')}: {t(sourceKey)}
        {snapshot.observedAt !== null
          ? ` · ${t('settings.provider.capability.observedAt', {
              date: new Date(snapshot.observedAt).toLocaleString(),
            })}`
          : ''}
      </p>
    </div>
  )
}
