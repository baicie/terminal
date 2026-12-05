import type { Host } from '@/types'
import { RenderListBody } from './components/render-list-body'
import { HostsLoadError } from './hosts-load-error'
import { HostDetailsPanel } from './host-details-panel'

interface HostsListPaneProps {
  loadError: string | null
  onRetry: () => void
  loading: boolean
  filteredHosts: Host[]
  searchQuery: string
  isMobile: boolean
  gridView: boolean
  isTeamEnabled: boolean
  currentTeamId?: string
  onConnect: (host: Host) => void
  onShareHostClick: (host: Host) => void
  onAddHost: () => void
  onEditHost: (host: Host) => void
  onPreviewHost: (host: Host) => void
  selectionMode: boolean
  selectedIds: Set<string>
  onToggleSelected: (host: Host) => void
  previewHost: Host | null
  groups: Parameters<typeof HostDetailsPanel>[0]['groups']
  onClosePreview: () => void
}

export function HostsListPane({
  loadError,
  onRetry,
  loading,
  filteredHosts,
  searchQuery,
  isMobile,
  gridView,
  isTeamEnabled,
  currentTeamId,
  onConnect,
  onShareHostClick,
  onAddHost,
  onEditHost,
  onPreviewHost,
  selectionMode,
  selectedIds,
  onToggleSelected,
  previewHost,
  groups,
  onClosePreview,
}: HostsListPaneProps) {
  return (
    <div className="flex min-h-0 flex-1 gap-4">
      <div className="min-w-0 flex-1">
        {loadError ? (
          <HostsLoadError message={loadError} onRetry={onRetry} />
        ) : (
          <RenderListBody
            loading={loading}
            filteredHosts={filteredHosts}
            searchQuery={searchQuery}
            isMobile={isMobile}
            gridView={gridView}
            isTeamEnabled={isTeamEnabled}
            currentTeamId={currentTeamId}
            onConnect={onConnect}
            onShareHostClick={onShareHostClick}
            onAddHost={onAddHost}
            onEditHost={onEditHost}
            onPreviewHost={onPreviewHost}
            selectionMode={selectionMode}
            selectedIds={selectedIds}
            onToggleSelected={onToggleSelected}
          />
        )}
      </div>
      {!isMobile && previewHost && (
        <HostDetailsPanel
          host={previewHost}
          groups={groups}
          onClose={onClosePreview}
          onConnect={onConnect}
          onEdit={onEditHost}
        />
      )}
    </div>
  )
}
