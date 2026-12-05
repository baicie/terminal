import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'

export function TransfersSettings() {
  const { t } = useTranslation()

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-lg border bg-card p-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-medium">
            {t('settings.transfersConcurrency')}
          </h3>
          <Badge variant="secondary">3</Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          {t('settings.transfersConcurrencyDescription')}
        </p>
      </div>

      <div className="space-y-2 rounded-lg border bg-card p-4">
        <h3 className="text-sm font-medium">
          {t('settings.transfersIntegrity')}
        </h3>
        <p className="text-xs text-muted-foreground">
          {t('settings.transfersIntegrityDescription')}
        </p>
      </div>

      <div className="space-y-2 rounded-lg border bg-card p-4">
        <h3 className="text-sm font-medium">{t('settings.transfersCancel')}</h3>
        <p className="text-xs text-muted-foreground">
          {t('settings.transfersCancelDescription')}
        </p>
      </div>
    </div>
  )
}
