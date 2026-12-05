import type { Host } from '@/types'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '@/components/ui/sonner'
import { HostDeleteConfirm } from './hosts-card-actions'
import { HostCardDesktop } from './host-card-desktop'
import { MobileHostCard } from './mobile-host-card'
import { activateHostCard, HostSelectionCheckbox } from './host-card-selection'

export type HostCardVariant = 'grid' | 'list' | 'mobile'

interface HostCardProps {
  host: Host
  variant: HostCardVariant
  index?: number
  isTeamEnabled?: boolean
  currentTeamId?: string
  onConnect: (host: Host) => void
  onShare?: (host: Host) => void
  /** Open the host dialog on this host. See `HostCardActions`. */
  onEdit: (host: Host) => void
  /** Open the read-only detail sheet. Falls back to connect when not provided. */
  onPreview?: (host: Host) => void
  selectionMode?: boolean
  selected?: boolean
  onToggleSelected?: (host: Host) => void
}

/** Host card for grid, list and mobile; deletion always goes through confirmation. */
export const HostCard: React.FC<HostCardProps> = ({
  host,
  variant,
  index = 0,
  isTeamEnabled = false,
  currentTeamId,
  onConnect,
  onShare,
  onEdit,
  onPreview,
  selectionMode = false,
  selected = false,
  onToggleSelected,
}) => {
  const { t } = useTranslation()
  const [sheetOpen, setSheetOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)

  const showTeamActions = isTeamEnabled && !!currentTeamId
  const iconColor = host.color || undefined

  const handleCopySsh = () => {
    void navigator.clipboard.writeText(`${host.username}@${host.hostname}`)
    toast.success(t('common.copied'))
    setSheetOpen(false)
  }

  const requestDelete = () => {
    setSheetOpen(false)
    setDeleteOpen(true)
  }

  const deleteConfirm = (
    <HostDeleteConfirm
      host={host}
      open={deleteOpen}
      onOpenChange={setDeleteOpen}
    />
  )

  const activate = () =>
    activateHostCard(host, {
      selectionMode,
      onConnect,
      onPreview,
      onToggleSelected,
    })

  const selectionBox = selectionMode ? (
    <HostSelectionCheckbox
      host={host}
      checked={selected}
      onToggle={() => onToggleSelected?.(host)}
    />
  ) : null

  // ── Mobile 变体：长按 / 右键弹出 Sheet ──────────────────
  if (variant === 'mobile') {
    return (
      <>
        <MobileHostCard
          host={host}
          iconColor={iconColor}
          sheetOpen={sheetOpen}
          showTeamActions={showTeamActions}
          labels={{
            connect: t('hosts.connect'),
            copySsh: t('hosts.copySsh'),
            share: showTeamActions && onShare ? t('teams.shareHost') : '',
            delete: t('common.delete'),
            edit: t('common.edit'),
          }}
          onSheetOpenChange={setSheetOpen}
          onConnect={onConnect}
          onPreview={onPreview}
          onShare={onShare}
          onCopySsh={handleCopySsh}
          onDelete={requestDelete}
          onEdit={onEdit}
        />
        {deleteConfirm}
      </>
    )
  }

  return (
    <HostCardDesktop
      host={host}
      variant={variant}
      index={index}
      iconColor={iconColor}
      showTeamActions={showTeamActions}
      selectionBox={selectionBox}
      deleteConfirm={deleteConfirm}
      activate={activate}
      onConnect={onConnect}
      onShare={onShare}
      onCopySsh={handleCopySsh}
      onRequestDelete={requestDelete}
      onEdit={onEdit}
    />
  )
}

export default HostCard
