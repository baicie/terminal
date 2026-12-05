import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  isCredentialMigrationSuccess,
  migrateCredentialResource,
  newCredentialMigrationOperationId,
} from '@/service/credential-provider-migration'
import {
  listModelProfiles,
  modelProfileSecretState,
} from '@/service/database/ai-profiles'

async function loadVaultKeyIds(): Promise<string[]> {
  try {
    const profiles = await listModelProfiles()
    return profiles
      .filter(profile => {
        const state = modelProfileSecretState(profile.secretRef)
        return state.ok && state.ref?.provider === 'vault'
      })
      .map(profile => profile.id)
  } catch {
    return []
  }
}

export function CredentialModelMigration({ provider }: { provider: string }) {
  const { t } = useTranslation()
  const [vaultKeyIds, setVaultKeyIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    void loadVaultKeyIds().then(ids => {
      if (!cancelled) setVaultKeyIds(ids)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const providerLabel = useMemo(() => {
    if (provider === 'system-keychain') {
      return t('settings.credentialProviderKeychain')
    }
    if (provider === 'windows-credential-manager') {
      return t('settings.credentialProviderWindows')
    }
    if (provider === 'secret-service') {
      return t('settings.credentialProviderSecretService')
    }
    return provider
  }, [provider, t])

  if (vaultKeyIds.length === 0) return null

  const migrate = async () => {
    if (busy) return
    setBusy(true)
    let migrated = 0
    let failed = 0
    for (const id of vaultKeyIds) {
      // One attempt = one operation id per key. A retry of the same user action
      // reuses it; a later explicit migration gets a fresh id instead of being
      // mistaken for a retry of a completed journal.
      const operationId = newCredentialMigrationOperationId('model', id)
      try {
        const result = await migrateCredentialResource({
          operationId,
          resourceType: 'model',
          resourceId: id,
          targetProvider: provider,
        })
        if (isCredentialMigrationSuccess(result)) migrated += 1
        else failed += 1
      } catch {
        failed += 1
      }
    }
    setBusy(false)
    setVaultKeyIds(await loadVaultKeyIds())
    if (failed === 0) {
      toast.success(
        t('settings.credentialMigrationSuccess', { count: migrated }),
      )
    } else {
      toast.error(
        t('settings.credentialMigrationPartial', { migrated, failed }),
      )
    }
  }

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          data-testid="credential-model-migrate"
        >
          {t('settings.credentialMigrationAction')}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t('settings.credentialMigrationTitle')}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t('settings.credentialMigrationDescription', {
              count: vaultKeyIds.length,
              provider: providerLabel,
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>
            {t('common.cancel')}
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={busy}
            onClick={event => {
              event.preventDefault()
              void migrate()
            }}
          >
            {t('settings.credentialMigrationConfirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
