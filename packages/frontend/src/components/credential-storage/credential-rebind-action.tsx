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
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  getCredentialProviderStatuses,
  type CredentialProviderStatus,
} from '@/service/credential-provider-status'
import {
  isCredentialMigrationSuccess,
  migrateCredentialResource,
  newCredentialMigrationOperationId,
} from '@/service/credential-provider-migration'
import type { ProviderId } from '@/service/credential-provider-ids'

const PROVIDER_LABEL: Record<string, string> = {
  'system-keychain': 'settings.credentialProviderKeychain',
  'windows-credential-manager': 'settings.credentialProviderWindows',
  'secret-service': 'settings.credentialProviderSecretService',
}

const STATE_LABEL: Record<string, string> = {
  available: 'settings.credentialProviderAvailable',
  locked: 'settings.credentialProviderLocked',
  denied: 'settings.credentialProviderDenied',
  unavailable: 'settings.credentialProviderUnavailable',
  unsupported: 'settings.credentialProviderUnsupported',
}

export function CredentialRebindAction({
  resourceType,
  resourceId,
  currentProvider,
  onMigrated,
}: {
  resourceType: 'host' | 'ssh-key'
  resourceId: string
  currentProvider: ProviderId
  onMigrated?: () => void
}) {
  const { t } = useTranslation()
  const [status, setStatus] = useState<CredentialProviderStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [conflict, setConflict] = useState(false)
  /*
   * Stable operation id for this component's lifetime.
   *
   * The old id was derived only from resource and target. If the first migration
   * succeeded, the component kept rendering on the *new* provider; clicking again
   * sent the same id with the reverse target, and the backend correctly rejected it
   * as a different request. More importantly, a retry after an error must resume
   * the same journal, while a *new* user action after a completed/conflicted one
   * needs a new id. The id is therefore created once per mounted action, when it
   * is first needed, and reused by every retry of that action.
   */
  const [operationId] = useState(
    () => newCredentialMigrationOperationId(resourceType, resourceId),
  )

  useEffect(() => {
    let cancelled = false
    void getCredentialProviderStatuses().then(statuses => {
      if (!cancelled) setStatus(statuses[0] ?? null)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const target = useMemo<ProviderId | null>(() => {
    if (currentProvider !== 'vault') return 'vault'
    if (status?.state === 'available' && status.provider !== 'vault') {
      return status.provider as ProviderId
    }
    return null
  }, [currentProvider, status])

  const targetLabel = target === 'vault'
    ? t('settings.credentialProviderVault')
    : PROVIDER_LABEL[target ?? '']
      ? t(PROVIDER_LABEL[target ?? ''])
      : t('settings.credentialProviderUnsupported')

  const migrate = async () => {
    if (!target || busy) return
    setBusy(true)
    try {
      const result = await migrateCredentialResource({
        operationId,
        resourceType,
        resourceId,
        targetProvider: target,
      })
      if (!isCredentialMigrationSuccess(result)) {
        const statuses = await getCredentialProviderStatuses()
        setStatus(statuses[0] ?? null)
        setConflict(true)
        toast.error(t('settings.credentialRebindConflict'), {
          description: t('settings.credentialRebindRetry'),
        })
        return
      }
      setConflict(false)
      toast.success(t('settings.credentialRebindSuccess', { provider: targetLabel }))
      onMigrated?.()
    } catch (error) {
      toast.error(t('settings.credentialRebindFailure'), {
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {status && currentProvider === 'vault' && target && (
        <Badge variant="outline" data-provider-state={status.state}>
          {targetLabel} · {t(STATE_LABEL[status.state] ?? 'settings.credentialProviderUnsupported')}
        </Badge>
      )}
      {status && currentProvider !== 'vault' && (
        <Badge variant="outline" data-provider-state={status.state}>
          {t(PROVIDER_LABEL[currentProvider] ?? 'settings.credentialProviderUnsupported')}
          {' · '}
          {t(STATE_LABEL[status.state] ?? 'settings.credentialProviderUnsupported')}
        </Badge>
      )}
      {conflict && (
        <p role="alert" className="text-xs text-destructive">
          {t('settings.credentialRebindConflict')}
        </p>
      )}
      {target ? (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button size="sm" variant="outline" disabled={busy}>
              {target === 'vault'
                ? t('settings.credentialRebindToVault')
                : t('settings.credentialRebindToDevice')}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t('settings.credentialRebindTitle')}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('settings.credentialRebindDescription', {
                  provider: targetLabel,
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
                {t('settings.credentialRebindConfirm')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : (
        status && (
          <span className="text-xs text-muted-foreground">
            {t(STATE_LABEL[status.state] ?? 'settings.credentialProviderUnsupported')}
          </span>
        )
      )}
    </div>
  )
}
