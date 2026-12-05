import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { useIsMobile } from '@/hooks/use-breakpoint'
import type { Group, Host } from '@/types'
import { HostDetailsBody } from './host-details-body'

interface HostDetailsSheetProps {
  host: Host | null
  groups: readonly Group[]
  onClose: () => void
  onConnect: (host: Host) => void
  onEdit: (host: Host) => void
}

/**
 * Read-only Host detail. Previewing never opens a connection; Connect is a
 * separate button at the bottom, and the page keeps the same host identity by id.
 */
export function HostDetailsSheet({
  host,
  groups,
  onClose,
  onConnect,
  onEdit,
}: HostDetailsSheetProps) {
  const isMobile = useIsMobile()

  return (
    <Sheet open={host !== null} onOpenChange={open => !open && onClose()}>
      <SheetContent
        side={isMobile ? 'bottom' : 'right'}
        className="flex w-full flex-col sm:max-w-md"
      >
        {host && (
          <>
            <SheetHeader>
              <SheetTitle className="truncate">{host.name}</SheetTitle>
              <SheetDescription className="font-mono">
                {host.username}@{host.hostname}:{host.port}
              </SheetDescription>
            </SheetHeader>

            <HostDetailsBody
              host={host}
              groups={groups}
              onClose={onClose}
              onConnect={onConnect}
              onEdit={onEdit}
            />
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
