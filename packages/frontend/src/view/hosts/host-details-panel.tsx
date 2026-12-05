import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { Group, Host } from '@/types'
import { HostDetailsBody } from './host-details-body'

interface HostDetailsPanelProps {
  host: Host
  groups: readonly Group[]
  onClose: () => void
  onConnect: (host: Host) => void
  onEdit: (host: Host) => void
}

/** Persistent wide-window Host detail; the narrow window uses the Sheet. */
export function HostDetailsPanel({
  host,
  groups,
  onClose,
  onConnect,
  onEdit,
}: HostDetailsPanelProps) {
  const { t } = useTranslation()

  return (
    <aside
      className="flex min-h-0 w-80 shrink-0 flex-col rounded-lg border bg-card"
      data-testid="host-details-panel"
    >
      <div className="flex items-start justify-between gap-2 border-b p-4">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-medium">{host.name}</h2>
          <p className="truncate font-mono text-xs text-muted-foreground">
            {host.username}@{host.hostname}:{host.port}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label={t('common.close')}
          data-testid="host-details-close"
        >
          <X />
        </Button>
      </div>
      <HostDetailsBody
        host={host}
        groups={groups}
        onClose={onClose}
        onConnect={onConnect}
        onEdit={onEdit}
      />
    </aside>
  )
}
