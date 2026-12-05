import type { Host } from '@/types'
import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'

export function activateHostCard(
  host: Host,
  actions: {
    selectionMode: boolean
    onConnect: (host: Host) => void
    onPreview?: (host: Host) => void
    onToggleSelected?: (host: Host) => void
  },
): void {
  if (actions.selectionMode) {
    actions.onToggleSelected?.(host)
    return
  }
  ;(actions.onPreview ?? actions.onConnect)(host)
}

export function HostSelectionCheckbox({
  host,
  checked,
  onToggle,
}: {
  host: Host
  checked: boolean
  onToggle: () => void
}) {
  const { t } = useTranslation()
  return (
    <Checkbox
      checked={checked}
      onClick={event => event.stopPropagation()}
      onCheckedChange={onToggle}
      aria-label={t('hosts.selectHost', { name: host.name })}
      className="absolute top-3 left-3 z-10 bg-background"
    />
  )
}
