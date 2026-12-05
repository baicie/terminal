/**
 * What a completed restore left behind.
 *
 * Split out of `restore-backup-panel.tsx`, which the source-size rule holds to 200 lines.
 * The panel decides *whether* a restore may run; this renders the report of one that did,
 * and the two do not share state — the panel passes three strings.
 */

import { useTranslation } from 'react-i18next'

export interface RestoreOutcome {
  databasePath: string
  vaultPath: string | null
  preRestoreSnapshot: string
  preRestoreVault: string | null
  stages: string[]
  externalCredentialRefs: number
  missingExternalCredentialRefs: number
  credentialsNeedRebind: boolean
}

export function RestoreOutcomeReport({ outcome }: { outcome: RestoreOutcome }) {
  const { t } = useTranslation()
  return (
    <div className="rounded-md border p-3 space-y-1" data-testid="restore-done">
      <p className="text-sm font-medium">{t('settings.restoreDone')}</p>
      <p className="text-xs break-all">{outcome.databasePath}</p>
      <p className="text-xs text-muted-foreground break-all">
        {t('settings.restoreKeptPrevious')}: {outcome.preRestoreSnapshot}
      </p>
      {/* The running process still holds the previous database; a restart is the next
          honest step and the journal makes it safe. */}
      <p className="text-xs text-muted-foreground">{t('settings.restoreRestartHint')}</p>
      {outcome.externalCredentialRefs > 0 ? (
        <p
          className={
            outcome.credentialsNeedRebind
              ? 'text-xs text-destructive'
              : 'text-xs text-muted-foreground'
          }
          data-testid="restore-credential-scope"
        >
          {outcome.credentialsNeedRebind
            ? t('settings.restoreCredentialsNeedRebind', {
                count: outcome.missingExternalCredentialRefs,
              })
            : t('settings.restoreCredentialsVerified')}
        </p>
      ) : null}
    </div>
  )
}
