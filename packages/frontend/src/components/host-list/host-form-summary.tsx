import type { Host } from '@/types'
import { Loader2, PlugZap } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import type { HostFormState } from './host-dialog-advanced-fields'
import type { HostTestConnectionState } from './test-connection-contract'
import { TestConnectionStatus } from './host-test-connection-status'

interface HostFormSummaryProps {
  form: HostFormState
  host?: Host | null
  jumpHost?: Host
  testConnection: {
    state: HostTestConnectionState
    savingHostKey: boolean
    start: () => void
    trustOnce: () => void
    trustAndSave: () => Promise<void>
    cancel: () => void
  }
}

function storedCredentialLabel(
  form: HostFormState,
  host: Host | null | undefined,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  if (form.authType === 'agent') {
    return t('hosts.testConnection.agentCredential')
  }
  const hasInlineSecret = Boolean(form.password || form.privateKey)
  const inlineSecretChanged =
    hasInlineSecret &&
    (!host ||
      (form.password ?? '') !== (host.password ?? '') ||
      (form.privateKey ?? '') !== (host.privateKey ?? ''))
  if (hasInlineSecret && inlineSecretChanged) {
    return t('hosts.testConnection.temporaryCredential')
  }
  if (!host) return t('hosts.testConnection.notStored')
  if (hasInlineSecret) {
    return t('hosts.testConnection.legacyCredential')
  }
  if (host.credentialRefProblem) {
    return t('hosts.testConnection.unreadableCredential')
  }
  const ref = host.credentialRef
  if (!ref || ref.kinds.length === 0) {
    return t('hosts.testConnection.notStored')
  }
  return t('hosts.testConnection.storedAt', {
    provider: ref.provider,
    version: ref.version,
  })
}

function authLabel(
  authType: HostFormState['authType'],
  t: (key: string) => string,
): string {
  switch (authType) {
    case 'password':
      return t('hosts.form.password')
    case 'key':
      return t('hosts.form.sshKey')
    case 'agent':
      return t('hosts.form.sshAgent')
    case 'cert':
      return t('hosts.form.sshCertificate')
  }
}

export function HostFormSummary({
  form,
  host,
  jumpHost,
  testConnection,
}: HostFormSummaryProps) {
  const { t } = useTranslation()
  const { state } = testConnection
  const running = state.status === 'running'
  const target = `${form.username || '—'}@${form.hostname || '—'}:${form.port || '—'}`

  return (
    <Card className="gap-3 py-4" data-testid="host-form-summary">
      <div className="flex items-center justify-between gap-3 px-4">
        <div>
          <h3 className="text-sm font-medium">
            {t('hosts.testConnection.summaryTitle')}
          </h3>
          <p className="text-xs text-muted-foreground">
            {t('hosts.testConnection.summaryDescription')}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={testConnection.start}
          disabled={running || testConnection.savingHostKey}
          data-testid="host-test-connection-button"
        >
          {running ? (
            <Loader2 data-icon="inline-start" className="animate-spin" />
          ) : (
            <PlugZap data-icon="inline-start" />
          )}
          {running
            ? t('hosts.testConnection.testing')
            : t('hosts.testConnection.action')}
        </Button>
      </div>

      <Separator />

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 px-4 text-sm">
        <dt className="text-muted-foreground">
          {t('hosts.testConnection.target')}
        </dt>
        <dd className="font-mono break-all">{target}</dd>
        <dt className="text-muted-foreground">
          {t('hosts.testConnection.authentication')}
        </dt>
        <dd>{authLabel(form.authType, t)}</dd>
        <dt className="text-muted-foreground">
          {t('hosts.testConnection.jump')}
        </dt>
        <dd>
          {form.jumpHostId
            ? jumpHost
              ? `${jumpHost.name} (${jumpHost.username}@${jumpHost.hostname}:${jumpHost.port})`
              : t('hosts.testConnection.jumpUnavailable')
            : t('hosts.testConnection.direct')}
        </dd>
        <dt className="text-muted-foreground">
          {t('hosts.testConnection.credential')}
        </dt>
        <dd>{storedCredentialLabel(form, host, t)}</dd>
      </dl>

      {state.status !== 'idle' && <Separator />}

      <div className="px-4">
        <TestConnectionStatus
          state={state}
          savingHostKey={testConnection.savingHostKey}
          onTrustOnce={testConnection.trustOnce}
          onTrustAndSave={testConnection.trustAndSave}
          onCancel={testConnection.cancel}
        />
      </div>
    </Card>
  )
}
