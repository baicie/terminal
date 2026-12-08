/** The honest state for a build compiled without the optional AI transport. */

import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { AiDockHeader, AiDockNotice } from './ai-dock-chrome'
import type { AiDockResourceProps } from './ai-dock-resource-entry'
import { AiDockResourceEntry } from './ai-dock-resource-entry'
import { AiDockDiagnostics } from './ai-dock-diagnostics'

export function AiDockFeatureOff({
  onClose,
  resource,
}: {
  onClose: () => void
  resource: AiDockResourceProps
}) {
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
      <div className="mt-3 px-3">
        <AiDockResourceEntry {...resource} />
        <div className="mt-3">
          <AiDockDiagnostics
            hostId={resource.hostId}
            sshSessionId={resource.sshSessionId}
            hostLabel={resource.hostLabel}
            readActive={resource.readActive}
          />
        </div>
      </div>
      <div className="mt-auto">
        <AiDockNotice />
      </div>
    </div>
  )
}
