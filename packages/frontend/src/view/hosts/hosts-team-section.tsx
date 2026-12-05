import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { TeamSharedSection } from './team-shared-section'
import type { SharedHost, SharedSnippet } from '@/store/team'
import { cn } from '@/lib/utils'

interface HostsTeamSectionProps {
  isMobile: boolean
  sharedHosts: SharedHost[]
  sharedSnippets: SharedSnippet[]
  isTeamEnabled: boolean
  currentTeamId?: string
  onImportSharedHost: (host: SharedHost) => Promise<void>
  onImportSharedSnippet: (snippet: SharedSnippet) => Promise<void>
}

export function HostsTeamSection({
  isMobile,
  sharedHosts,
  sharedSnippets,
  isTeamEnabled,
  currentTeamId,
  onImportSharedHost,
  onImportSharedSnippet,
}: HostsTeamSectionProps) {
  const { t } = useTranslation()

  return (
    <>
      <TeamSharedSection
        isMobile={isMobile}
        sharedHosts={sharedHosts}
        sharedSnippets={sharedSnippets}
        isTeamEnabled={isTeamEnabled}
        currentTeamId={currentTeamId}
        onImportSharedHost={onImportSharedHost}
        onImportSharedSnippet={onImportSharedSnippet}
      />
      {!isTeamEnabled && (
        <div className={cn(isMobile && 'px-3 pt-3')}>
          <Alert className="border-border/60 bg-secondary/20 py-3">
            <AlertTitle className="text-sm font-medium">
              {t('hosts.inviteMembers')}
            </AlertTitle>
            <AlertDescription className="text-xs text-muted-foreground">
              {t('hosts.inviteDesc')}
            </AlertDescription>
          </Alert>
        </div>
      )}
    </>
  )
}
