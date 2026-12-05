import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DecryptDialog } from './decrypt-dialog'
import { HostsMobileToolbar } from './hosts-mobile-toolbar'
import { HostsToolbar } from './hosts-toolbar'
import { MobileToolbarSheet } from './mobile-toolbar-sheet'
import { QuickConnectDialog } from './quick-connect-dialog'
import { ConnectCredentialDialog } from './connect-credential-dialog'
import { useHostsViewHandlers } from './use-hosts-view-handlers'
import { HostsTeamSection } from './hosts-team-section'
import { HostBulkActions } from './host-bulk-actions'
import { HostDetailsSheet } from './host-details-sheet'
import { filterManagedHosts, useHostManagement } from './use-host-management'
import { HostsListPane } from './hosts-list-pane'
import { HostDialog } from '@/components/host-list/host-dialog'
import { OpenSshImportDialog } from '@/features/import/open-ssh-import-dialog'
import SerialDialog from '@/components/serial-dialog'
import { ShareHostDialog } from '@/components/share-host-dialog'
import FAB from '@/components/ui/fab'
import {
  ViewContainer,
  ViewContent,
  ViewHeader,
} from '@/components/view-container'
import { useIsMobile } from '@/hooks/use-breakpoint'
import { cn } from '@/lib/utils'
import { useHostStore } from '@/store/host'
import { useCurrentTeam, useIsTeamEnabled, useTeamStore } from '@/store/team'

const HostsView: React.FC = () => {
  const { t } = useTranslation()
  const hostStore = useHostStore()
  const hosts = useHostStore(s => s.hosts)
  const isTeamEnabled = useIsTeamEnabled()
  const currentTeam = useCurrentTeam()
  const sharedHosts = useTeamStore(s => s.sharedHosts)
  const sharedSnippets = useTeamStore(s => s.sharedSnippets)
  const isMobile = useIsMobile()

  const [hostDialogOpen, setHostDialogOpen] = useState(false)
  const [importDialogOpen, setImportDialogOpen] = useState(false)
  const [mobileToolbarOpen, setMobileToolbarOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [searchQuery, setSearchQuery] = useState('')
  const [groupFilter, setGroupFilter] = useState('all')
  const [gridView, setGridView] = useState(true)

  const handlers = useHostsViewHandlers()
  const {
    editingHost,
    setEditingHost,
    handleEditHost,
    shareDialogOpen,
    setShareDialogOpen,
    shareDialogHost,
    decryptDialogOpen,
    setDecryptDialogOpen,
    decryptPassword,
    setDecryptPassword,
    decryptingHost,
    serialDialogOpen,
    setSerialDialogOpen,
    quickConnectTarget,
    setQuickConnectTarget,
    handleImportSharedSnippet,
    handleImportSharedHost,
    handleDecryptAndImport,
    handleShareHostClick,
    handleShareHost,
    handleConnect,
    handleNewLocalTerminal,
    handleQuickConnect,
    handleConnectBarSubmit,
    credentialPromptHost,
    setCredentialPromptHost,
    handleOneTimeConnect,
  } = handlers

  const management = useHostManagement(hosts)

  useEffect(() => {
    // Abort the previous load when the view unmounts or retries, so a late
    // failure cannot mark a view that is already gone as broken.
    const controller = new AbortController()
    setLoading(true)
    setLoadError(null)
    void hostStore
      .loadHosts(controller.signal)
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setLoadError(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    void hostStore.loadGroups().catch((error: unknown) => {
      console.error('Failed to load host groups:', error)
    })
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadToken])

  useEffect(() => {
    if (isTeamEnabled && currentTeam) {
      void useTeamStore.getState().loadSharedHosts(currentTeam.id)
      void useTeamStore.getState().loadSharedSnippets(currentTeam.id)
    }
  }, [isTeamEnabled, currentTeam])

  const filteredHosts = filterManagedHosts(hosts, searchQuery, groupFilter)

  return (
    <ViewContainer>
      {isMobile ? (
        <HostsMobileToolbar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onConnectBarSubmit={handleConnectBarSubmit}
          onOpenMobileSheet={() => setMobileToolbarOpen(true)}
          gridView={gridView}
          onGridViewChange={setGridView}
        />
      ) : (
        <HostsToolbar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onConnectBarSubmit={handleConnectBarSubmit}
          onOpenHostDialog={() => setHostDialogOpen(true)}
          onNewLocalTerminal={handleNewLocalTerminal}
          onOpenSerialDialog={() => setSerialDialogOpen(true)}
          onOpenImportDialog={() => setImportDialogOpen(true)}
          gridView={gridView}
          onGridViewChange={setGridView}
          onReload={() => setReloadToken(token => token + 1)}
          groups={hostStore.groups}
          groupFilter={groupFilter}
          onGroupFilterChange={setGroupFilter}
          selectionMode={management.selectionMode}
          onToggleSelectionMode={management.toggleSelectionMode}
        />
      )}

      <ViewContent
        className={cn(
          'flex flex-col min-h-0',
          isMobile ? 'p-0 gap-2' : 'p-4 sm:p-6 gap-4',
        )}
      >
        <HostsTeamSection
          isMobile={isMobile}
          sharedHosts={sharedHosts}
          sharedSnippets={sharedSnippets}
          isTeamEnabled={isTeamEnabled}
          currentTeamId={currentTeam?.id}
          onImportSharedHost={handleImportSharedHost}
          onImportSharedSnippet={handleImportSharedSnippet}
        />

        {isMobile ? (
          <div className="px-3 pt-1 pb-2">
            <p className="text-xs text-muted-foreground">
              {t('hosts.count', { count: filteredHosts.length })}
            </p>
          </div>
        ) : (
          <ViewHeader
            title={t('hosts.title')}
            description={t('hosts.count', { count: filteredHosts.length })}
            className="slide-in-from-bottom fade-in"
          />
        )}

        {management.selectionMode && (
          <HostBulkActions
            selectedHosts={management.selectedHosts}
            groups={hostStore.groups}
            busy={management.busy}
            onSelectAll={management.selectAll}
            onClearSelection={management.clearSelection}
            onAddTags={management.addTags}
            onRemoveTags={management.removeTags}
            onMoveToGroup={management.moveToGroup}
            onDelete={management.deleteSelected}
          />
        )}

        <HostsListPane
          loadError={loadError}
          onRetry={() => setReloadToken(token => token + 1)}
          loading={loading}
          filteredHosts={filteredHosts}
          searchQuery={searchQuery}
          isMobile={isMobile}
          gridView={gridView}
          isTeamEnabled={isTeamEnabled}
          currentTeamId={currentTeam?.id}
          onConnect={handleConnect}
          onShareHostClick={handleShareHostClick}
          onAddHost={() => setHostDialogOpen(true)}
          onEditHost={handleEditHost}
          onPreviewHost={management.setPreviewHost}
          selectionMode={management.selectionMode}
          selectedIds={management.selectedIds}
          onToggleSelected={host => management.toggleSelected(host.id)}
          previewHost={management.previewHost}
          groups={hostStore.groups}
          onClosePreview={() => management.setPreviewHost(null)}
        />
      </ViewContent>

      {isMobile && (
        <>
          <FAB
            onClick={() => setHostDialogOpen(true)}
            title={t('hosts.addHost')}
          />
          <MobileToolbarSheet
            open={mobileToolbarOpen}
            onOpenChange={setMobileToolbarOpen}
            onNewHost={() => setHostDialogOpen(true)}
            onNewLocalTerminal={handleNewLocalTerminal}
            onSerialConnect={() => setSerialDialogOpen(true)}
          />
        </>
      )}

      {/*
        `host` is what makes this an edit rather than a create: with it,
        `handleSubmit` calls `updateHost` and the form is seeded from the stored
        row. Without it the dialog has only ever been able to create.
      */}
      <HostDialog
        open={hostDialogOpen || editingHost !== null}
        host={editingHost ?? undefined}
        onClose={() => {
          setHostDialogOpen(false)
          setEditingHost(null)
        }}
      />
      <OpenSshImportDialog
        open={importDialogOpen}
        onOpenChange={setImportDialogOpen}
      />
      {isMobile && (
        <HostDetailsSheet
          host={management.previewHost}
          groups={hostStore.groups}
          onClose={() => management.setPreviewHost(null)}
          onConnect={handleConnect}
          onEdit={handleEditHost}
        />
      )}
      <QuickConnectDialog
        open={quickConnectTarget !== null}
        target={quickConnectTarget}
        onOpenChange={open => {
          if (!open) setQuickConnectTarget(null)
        }}
        onConnect={handleQuickConnect}
      />
      <ConnectCredentialDialog
        host={credentialPromptHost}
        onOpenChange={open => {
          if (!open) setCredentialPromptHost(null)
        }}
        onConnect={handleOneTimeConnect}
      />
      <SerialDialog
        open={serialDialogOpen}
        onClose={() => setSerialDialogOpen(false)}
        onConnect={handlers.handleConnectSerial}
      />
      <ShareHostDialog
        open={shareDialogOpen}
        onOpenChange={setShareDialogOpen}
        host={shareDialogHost}
        onShare={handleShareHost}
      />
      <DecryptDialog
        open={decryptDialogOpen}
        onOpenChange={setDecryptDialogOpen}
        hostName={
          decryptingHost
            ? ((decryptingHost.hostData as Record<string, unknown>)
                .name as string)
            : ''
        }
        password={decryptPassword}
        onPasswordChange={setDecryptPassword}
        onDecrypt={handleDecryptAndImport}
      />
    </ViewContainer>
  )
}

export default HostsView
