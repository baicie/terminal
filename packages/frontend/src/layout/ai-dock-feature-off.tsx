/** The honest state for a build compiled without the optional AI transport. */

import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { AiDockHeader, AiDockNotice } from './ai-dock-chrome'

export function AiDockFeatureOff({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="flex h-full flex-col" data-testid="ai-dock">
      <AiDockHeader onClose={onClose} />
      <div className="p-3">
        <Alert variant="destructive" data-testid="ai-feature-disabled">
          <AlertTitle>{t('ai.featureDisabledTitle')}</AlertTitle>
          <AlertDescription>{t('ai.featureDisabled')}</AlertDescription>
        </Alert>
      </div>
      <div className="mt-auto">
        <AiDockNotice />
      </div>
    </div>
  )
}
