import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getVersion } from '@tauri-apps/api/app'
import { Badge } from '@/components/ui/badge'

export function AboutSettings() {
  const { t } = useTranslation()
  const [version, setVersion] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void getVersion()
      .then(value => {
        if (!cancelled) setVersion(value)
      })
      .catch(() => {
        if (!cancelled) setVersion(t('settings.aboutUnknownVersion'))
      })
    return () => {
      cancelled = true
    }
  }, [t])

  return (
    <div className="space-y-4 rounded-lg border bg-card p-4">
      <div className="flex items-center gap-3">
        <h3 className="text-base font-medium">{t('settings.aboutProduct')}</h3>
        <Badge variant="outline">{version ?? t('common.loading')}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        {t('settings.aboutDescription')}
      </p>
      <p className="text-xs text-muted-foreground">
        {t('settings.aboutRuntime')}
      </p>
    </div>
  )
}
