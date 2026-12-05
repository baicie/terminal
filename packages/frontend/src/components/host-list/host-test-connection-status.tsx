import { Loader2, ShieldAlert, ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  formatTestConnectionElapsed,
  type HostTestConnectionState,
  type TestConnectionValidation,
} from './test-connection-contract'
import { HostKeyStatus } from './host-test-connection-host-key'
function validationMessage(
  validation: TestConnectionValidation,
  t: (key: string) => string,
): string {
  switch (validation) {
    case 'invalid-target':
      return t('hosts.testConnection.invalidTarget')
    case 'credential-required':
      return t('hosts.testConnection.credentialRequired')
    case 'jump-unavailable':
      return t('hosts.testConnection.jumpUnavailable')
    case 'system-provider-test-unsupported':
      return t('hosts.testConnection.systemProviderTestUnsupported')
  }
}

export function TestConnectionStatus({
  state,
  savingHostKey,
  onTrustOnce,
  onTrustAndSave,
  onCancel,
}: {
  state: HostTestConnectionState
  savingHostKey: boolean
  onTrustOnce: () => void
  onTrustAndSave: () => Promise<void>
  onCancel: () => void
}) {
  const { t } = useTranslation()
  if (state.status === 'idle') return null
  if (state.status === 'running') {
    const phase =
      state.phase === 'host-key'
        ? t('hosts.testConnection.phaseHostKey')
        : state.phase === 'connecting'
          ? t('hosts.testConnection.phaseConnecting')
          : t('hosts.testConnection.phaseClosing')
    return (
      <div
        className="flex items-center justify-between gap-3 text-sm"
        role="status"
        aria-live="polite"
        data-testid="host-test-connection-running"
      >
        <span className="flex items-center gap-2">
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
          {phase}
        </span>
        <span className="text-muted-foreground tabular-nums">
          {formatTestConnectionElapsed(state.elapsedMs)}
        </span>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
    )
  }

  if (state.status === 'success') {
    return (
      <Alert role="status" data-testid="host-test-connection-success">
        <ShieldCheck />
        <AlertTitle>{t('hosts.testConnection.successTitle')}</AlertTitle>
        <AlertDescription>
          {t('hosts.testConnection.success', {
            duration: formatTestConnectionElapsed(state.elapsedMs),
          })}
        </AlertDescription>
      </Alert>
    )
  }

  if (state.status === 'validation-error') {
    return (
      <Alert
        variant="destructive"
        data-testid="host-test-connection-validation"
      >
        <ShieldAlert />
        <AlertTitle>{t('hosts.testConnection.invalidTitle')}</AlertTitle>
        <AlertDescription>
          {validationMessage(state.validation, t)}
        </AlertDescription>
      </Alert>
    )
  }

  if (state.status === 'timeout') {
    return (
      <Alert variant="destructive" data-testid="host-test-connection-timeout">
        <ShieldAlert />
        <AlertTitle>{t('hosts.testConnection.failedTitle')}</AlertTitle>
        <AlertDescription>
          {t('hosts.testConnection.timeout', {
            duration: formatTestConnectionElapsed(state.elapsedMs),
          })}
        </AlertDescription>
      </Alert>
    )
  }

  if (state.status === 'cancelled') {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        {t('hosts.testConnection.cancelled')}
      </p>
    )
  }

  if (state.status === 'error') {
    return (
      <Alert variant="destructive" data-testid="host-test-connection-error">
        <ShieldAlert />
        <AlertTitle>{t('hosts.testConnection.failedTitle')}</AlertTitle>
        <AlertDescription>
          <p className="break-words font-mono text-xs">{state.error}</p>
          <p>
            {t('hosts.testConnection.elapsed', {
              duration: formatTestConnectionElapsed(state.elapsedMs),
            })}
          </p>
        </AlertDescription>
      </Alert>
    )
  }

  if (state.status === 'cleanup-error') {
    return (
      <Alert
        variant="destructive"
        data-testid="host-test-connection-cleanup-error"
      >
        <ShieldAlert />
        <AlertTitle>
          {t('hosts.testConnection.cleanupFailedTitle')}
        </AlertTitle>
        <AlertDescription>
          <p className="break-words font-mono text-xs">{state.error}</p>
          <p>{t('hosts.testConnection.cleanupFailed')}</p>
        </AlertDescription>
      </Alert>
    )
  }

  return (
    <HostKeyStatus
      state={state}
      savingHostKey={savingHostKey}
      onTrustOnce={onTrustOnce}
      onTrustAndSave={onTrustAndSave}
      onCancel={onCancel}
    />
  )
}
