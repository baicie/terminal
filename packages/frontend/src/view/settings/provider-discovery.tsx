import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { discoverModels } from '@/features/ai/provider-test'

export function ProviderDiscovery({
  instanceId,
  onRefresh,
  onError,
}: {
  instanceId: string | null
  onRefresh(): Promise<void> | void
  onError(message: string): void
}) {
  const { t } = useTranslation()
  const [discovering, setDiscovering] = useState(false)
  const [discovery, setDiscovery] = useState<string | null>(null)

  const discover = async () => {
    if (!instanceId || discovering) return
    setDiscovering(true)
    setDiscovery(null)
    try {
      const models = await discoverModels(instanceId)
      setDiscovery(
        t('settings.provider.instance.discovered', { count: models.length }),
      )
      await onRefresh()
    } catch (failure) {
      onError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setDiscovering(false)
    }
  }

  return (
    <div className="space-y-1">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!instanceId || discovering}
        onClick={() => void discover()}
      >
        {discovering ? <Loader2 className="size-4 animate-spin" /> : null}
        {discovering
          ? t('settings.provider.instance.discovering')
          : t('settings.provider.instance.discover')}
      </Button>
      {discovery ? (
        <p className="text-xs text-muted-foreground" role="status">
          {discovery}
        </p>
      ) : null}
      {!instanceId ? (
        <p className="text-xs text-muted-foreground">
          {t('settings.provider.instance.discoverRequiresSave')}
        </p>
      ) : null}
    </div>
  )
}
