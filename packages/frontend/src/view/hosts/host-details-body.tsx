import { useEffect, useState } from 'react'
import { Pencil, Plug } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { getKnownHosts } from '@/service/database'
import { loadRecentHosts } from '@/features/connection-explorer/recent-connections'
import type { Group, Host } from '@/types'

interface HostDetailsBodyProps {
  host: Host
  groups: readonly Group[]
  onClose: () => void
  onConnect: (host: Host) => void
  onEdit: (host: Host) => void
}

function credentialLabel(
  host: Host,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  if (host.credentialRefProblem) {
    return t('hosts.details.credentialProblem')
  }
  const ref = host.credentialRef
  if (!ref || ref.kinds.length === 0) {
    return t('hosts.details.noCredential')
  }
  return t('hosts.details.storedCredential', {
    provider: ref.provider,
    version: ref.version,
  })
}

/**
 * Shared read-only detail body for the wide panel and the narrow Sheet.
 *
 * Previewing never opens a connection: Connect is a separate action, and the
 * facts are read only from the selected host row.
 */
export function HostDetailsBody({
  host,
  groups,
  onClose,
  onConnect,
  onEdit,
}: HostDetailsBodyProps) {
  const { t } = useTranslation()
  const [fingerprint, setFingerprint] = useState<string | null>(null)
  const [lastConnectedAt, setLastConnectedAt] = useState<number | null>(null)
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    let cancelled = false
    setChecking(true)
    void Promise.all([getKnownHosts(), loadRecentHosts([host], 1)])
      .then(([known, recent]) => {
        if (cancelled) return
        const match = known.find(
          entry =>
            entry.hostname.toLowerCase() === host.hostname.toLowerCase() &&
            entry.port === host.port,
        )
        setFingerprint(match?.fingerprint ?? null)
        setLastConnectedAt(recent[0]?.lastConnectedAt ?? null)
      })
      .catch(() => {
        if (!cancelled) {
          setFingerprint(null)
          setLastConnectedAt(null)
        }
      })
      .finally(() => {
        if (!cancelled) setChecking(false)
      })
    return () => {
      cancelled = true
    }
  }, [host])

  const group = host.groupId
    ? groups.find(candidate => candidate.id === host.groupId)
    : undefined

  return (
    <>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted-foreground">{t('hosts.details.group')}</dt>
          <dd>{group?.name ?? t('hosts.ungrouped')}</dd>
          <dt className="text-muted-foreground">
            {t('hosts.details.authentication')}
          </dt>
          <dd className="font-mono">{host.authType}</dd>
          <dt className="text-muted-foreground">{t('hosts.details.tags')}</dt>
          <dd className="flex flex-wrap gap-1">
            {(host.tags ?? []).length > 0
              ? host.tags?.map(tag => (
                  <Badge key={tag} variant="outline">
                    {tag}
                  </Badge>
                ))
              : '—'}
          </dd>
          <dt className="text-muted-foreground">
            {t('hosts.details.credential')}
          </dt>
          <dd>{credentialLabel(host, t)}</dd>
          {host.identityFilePath && (
            <>
              <dt className="text-muted-foreground">
                {t('hosts.details.identityFile')}
              </dt>
              <dd className="break-all font-mono text-xs">
                {host.identityFilePath}
              </dd>
            </>
          )}
          <dt className="text-muted-foreground">
            {t('hosts.details.hostKey')}
          </dt>
          <dd className="break-all font-mono text-xs">
            {checking
              ? t('common.loading')
              : (fingerprint ?? t('hosts.details.hostKeyUnknown'))}
          </dd>
          <dt className="text-muted-foreground">
            {t('hosts.details.lastConnected')}
          </dt>
          <dd>
            {lastConnectedAt === null
              ? t('hosts.details.neverConnected')
              : new Date(lastConnectedAt).toLocaleString()}
          </dd>
        </dl>
        <Separator />
        <p className="text-xs text-muted-foreground">
          {t('hosts.details.previewHint')}
        </p>
      </div>

      <div className="flex flex-row justify-end gap-2 border-t px-4 pt-3">
        <Button
          variant="outline"
          onClick={() => {
            onEdit(host)
            onClose()
          }}
        >
          <Pencil data-icon="inline-start" />
          {t('common.edit')}
        </Button>
        <Button
          onClick={() => {
            onConnect(host)
            onClose()
          }}
          data-testid="host-details-connect"
        >
          <Plug data-icon="inline-start" />
          {t('hosts.connect')}
        </Button>
      </div>
    </>
  )
}
