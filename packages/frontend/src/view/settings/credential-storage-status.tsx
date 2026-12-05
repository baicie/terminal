import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import {
  getCredentialProviderStatuses,
  type CredentialProviderState,
  type CredentialProviderStatus,
} from '@/service/credential-provider-status'
import { CredentialModelMigration } from './credential-model-migration'

const STATE_LABEL: Record<CredentialProviderState, string> = {
  available: 'settings.credentialProviderAvailable',
  locked: 'settings.credentialProviderLocked',
  denied: 'settings.credentialProviderDenied',
  unavailable: 'settings.credentialProviderUnavailable',
  unsupported: 'settings.credentialProviderUnsupported',
}

const STATE_VARIANT: Record<
  CredentialProviderState,
  'secondary' | 'outline' | 'destructive'
> = {
  available: 'secondary',
  locked: 'outline',
  denied: 'destructive',
  unavailable: 'destructive',
  unsupported: 'outline',
}

const PROVIDER_LABEL: Record<string, string> = {
  'system-keychain': 'settings.credentialProviderKeychain',
  'windows-credential-manager': 'settings.credentialProviderWindows',
  'secret-service': 'settings.credentialProviderSecretService',
}

export function CredentialStorageStatus() {
  const { t } = useTranslation()
  const [status, setStatus] = useState<CredentialProviderStatus | null>(null)

  useEffect(() => {
    let cancelled = false
    void getCredentialProviderStatuses().then(statuses => {
      if (cancelled) return
      // The backend reports the provider that belongs to this platform. Taking
      // the first entry avoids pretending a missing Windows/Linux adapter means
      // "macOS Keychain is unsupported".
      setStatus(statuses[0] ?? null)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const state = status?.state ?? 'unsupported'

  return (
    <div
      className="bg-card rounded-lg border p-4 space-y-2"
      data-testid="credential-storage-status"
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium">
            {t('settings.credentialStorage')}
          </h3>
          <p className="text-xs text-muted-foreground">
            {t('settings.credentialStorageDesc')}
          </p>
        </div>
        <Badge variant={STATE_VARIANT[state]} data-provider-state={state}>
          {t(STATE_LABEL[state])}
        </Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        {PROVIDER_LABEL[status?.provider ?? '']
          ? t(PROVIDER_LABEL[status?.provider ?? ''])
          : t('settings.credentialProviderUnsupported')}
      </p>
      {status?.detail && (
        <p className="text-xs text-muted-foreground">{status.detail}</p>
      )}
      {state === 'available' && status && (
        <CredentialModelMigration provider={status.provider} />
      )}
    </div>
  )
}
