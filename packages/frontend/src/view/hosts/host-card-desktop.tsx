import type { ReactNode } from 'react'
import type { Host } from '@/types'
import { Server, Star } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useStagger } from '@/hooks/use-stagger-animation'
import { cn } from '@/lib/utils'
import { HostCardActions } from './hosts-card-actions'

interface HostCardDesktopProps {
  host: Host
  variant: 'grid' | 'list'
  index: number
  iconColor?: string
  showTeamActions: boolean
  selectionBox: ReactNode
  deleteConfirm: ReactNode
  activate: () => void
  onConnect: (host: Host) => void
  onShare?: (host: Host) => void
  onCopySsh: () => void
  onRequestDelete: () => void
  onEdit: (host: Host) => void
}

export function HostCardDesktop({
  host,
  variant,
  index,
  iconColor,
  showTeamActions,
  selectionBox,
  deleteConfirm,
  activate,
  onConnect,
  onShare,
  onCopySsh,
  onRequestDelete,
  onEdit,
}: HostCardDesktopProps) {
  const { t } = useTranslation()
  const staggerGrid = useStagger({ variant: 'fade-in-bottom' })
  const staggerList = useStagger({ variant: 'fade-in-right' })

  const actions = (
    <HostCardActions
      host={host}
      showTeamActions={showTeamActions}
      onConnect={onConnect}
      onShare={onShare}
      onCopySsh={onCopySsh}
      onRequestDelete={onRequestDelete}
      onEdit={onEdit}
    />
  )

  if (variant === 'list') {
    const anim = staggerList(index)
    return (
      <div className={cn('relative group', anim.className)} style={anim.style}>
        <button
          type="button"
          className={cn(
            'card-interactive flex items-center gap-3 p-3 pr-10 rounded-lg w-full',
            'border border-border/50 bg-card/80 text-left',
          )}
          onClick={activate}
        >
          <Server
            className="size-5 shrink-0"
            style={iconColor ? { color: iconColor } : undefined}
          />
          <div className="flex-1 min-w-0">
            <div className="font-medium truncate">{host.name}</div>
            <div className="text-sm text-muted-foreground truncate">
              {t('hosts.sshAuth', { username: host.username })} ·{' '}
              {host.hostname}
            </div>
          </div>
          {host.isFavorite && (
            <Star className="size-4 fill-warning text-warning shrink-0" />
          )}
        </button>
        {actions}
        {selectionBox}
        {deleteConfirm}
      </div>
    )
  }

  const anim = staggerGrid(index)
  return (
    <div className="relative group">
      <button
        type="button"
        className={cn(
          'card-interactive text-left w-full p-4 rounded-xl',
          'border border-border/50 bg-card/80',
          anim.className,
        )}
        style={anim.style}
        onClick={activate}
      >
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-lg bg-secondary/80">
            <Server
              className="size-6"
              style={iconColor ? { color: iconColor } : undefined}
            />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="font-medium truncate">{host.name}</h3>
              {host.isFavorite && (
                <Star className="size-4 fill-warning text-warning shrink-0" />
              )}
            </div>
            <p className="text-sm text-muted-foreground truncate mt-0.5">
              {t('hosts.sshAuth', { username: host.username })}
            </p>
            <p className="text-xs text-muted-foreground/80 truncate mt-1">
              {host.username}@{host.hostname}:{host.port}
            </p>
          </div>
        </div>
      </button>
      {actions}
      {selectionBox}
      {deleteConfirm}
    </div>
  )
}
