import { ShieldAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import type { HostTestConnectionState } from './test-connection-contract'

type HostKeyState = Extract<
  HostTestConnectionState,
  { status: 'host-key' } | { status: 'host-key-changed' }
>

export function HostKeyStatus({
  state,
  savingHostKey,
  onTrustOnce,
  onTrustAndSave,
  onCancel,
}: {
  state: HostKeyState
  savingHostKey: boolean
  onTrustOnce: () => void
  onTrustAndSave: () => Promise<void>
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const prompt = state.prompt
  const changed = state.status === 'host-key-changed'

  return (
    <Alert
      variant={changed ? 'destructive' : 'default'}
      data-testid={
        changed
          ? 'host-test-connection-host-key-changed'
          : 'host-test-connection-host-key-prompt'
      }
    >
      <ShieldAlert />
      <AlertTitle>
        {changed
          ? t('hosts.testConnection.hostKeyChangedTitle')
          : t('hosts.testConnection.hostKeyPromptTitle')}
      </AlertTitle>
      <AlertDescription className="gap-3">
        <p>
          {changed
            ? t('hosts.testConnection.hostKeyChangedDescription', {
                host: prompt.probe.host,
                port: prompt.probe.port,
              })
            : t('hosts.testConnection.hostKeyPromptDescription', {
                host: prompt.probe.host,
                port: prompt.probe.port,
                role:
                  prompt.role === 'jump'
                    ? t('hosts.testConnection.jump')
                    : t('hosts.testConnection.target'),
              })}
        </p>
        <p className="font-mono text-xs break-all">
          {prompt.probe.algorithm} {prompt.probe.fingerprint}
        </p>
        {!changed && (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              onClick={onTrustOnce}
              disabled={savingHostKey}
            >
              {t('hosts.testConnection.trustOnce')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void onTrustAndSave()}
              disabled={savingHostKey}
            >
              {savingHostKey
                ? t('hosts.testConnection.trusting')
                : t('hosts.testConnection.trustAndSave')}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
              {t('common.cancel')}
            </Button>
          </div>
        )}
      </AlertDescription>
    </Alert>
  )
}
