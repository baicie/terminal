import {
  BellIcon,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Folder,
  FolderUp,
  PanelLeft,
  Plus,
  Rows2,
  Search,
  Settings,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'
import { isTauri } from '@tauri-apps/api/core'
import WorkspaceSwitcher from '@/components/workspace-switcher'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Separator } from '@/components/ui/separator'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useIsMobile } from '@/hooks/use-breakpoint'
import MenuTabs from '@/layout/tabs'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store/app'
import { useNotificationStore } from '@/store/notification'
import { useTransferQueue } from '@/store/transfer-queue'
import { useWorkspaceStore } from '@/store/workspace'
import { ToolbarOverlays } from './toolbar-overlays'
import { MobileToolbar } from './mobile-toolbar'
import { isTerminalPath, terminalTabPath } from '@/router/terminal-route'

function isMacPlatform(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false
  }
  if (!isTauri()) return false
  return /mac|darwin/i.test(
    `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`,
  )
}

const TopToolbar: React.FC<{ onToggleSidebar: () => void }> = ({
  onToggleSidebar,
}) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const addTab = useAppStore(state => state.addTab)
  const activeTabId = useAppStore(state => state.activeTabId)
  const activeTabLabel = useAppStore(
    state => state.tabs.find(tab => tab.id === state.activeTabId)?.label ?? null,
  )
  const splitTab = useAppStore(state => state.splitTab)
  const activeWorkspaceName = useWorkspaceStore(
    state =>
      state.workspaces.find(workspace => workspace.id === state.activeWorkspaceId)
        ?.name ?? null,
  )
  const isMobile = useIsMobile()
  const unreadCount = useNotificationStore(
    state =>
      state.notifications.filter(notification => !notification.read).length,
  )
  const activeTransferCount = useTransferQueue(
    state =>
      state.transfers.filter(
        transfer =>
          transfer.status === 'running' || transfer.status === 'queued',
      ).length,
  )
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false)
  const [hostDialogOpen, setHostDialogOpen] = useState(false)
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false)
  const [notificationPanelOpen, setNotificationPanelOpen] = useState(false)

  useEffect(() => {
    const openCommandPalette = () => setCommandPaletteOpen(true)
    const openNewSsh = () => setHostDialogOpen(true)
    window.addEventListener('shortcut:command-palette', openCommandPalette)
    window.addEventListener('shortcut:new-ssh', openNewSsh)
    return () => {
      window.removeEventListener('shortcut:command-palette', openCommandPalette)
      window.removeEventListener('shortcut:new-ssh', openNewSsh)
    }
  }, [])

  const overlays = (
    <ToolbarOverlays
      commandPaletteOpen={commandPaletteOpen}
      hostDialogOpen={hostDialogOpen}
      notificationPanelOpen={notificationPanelOpen}
      onCommandPaletteOpenChange={setCommandPaletteOpen}
      onHostDialogOpenChange={setHostDialogOpen}
      onNotificationPanelOpenChange={setNotificationPanelOpen}
    />
  )
  const handleNewLocalTerminal = () => {
    const newTab = addTab({ label: 'Local', type: 'local' })
    navigate(terminalTabPath(newTab.id))
  }
  const padForMacTrafficLights = isMacPlatform()
  const canSplit = isTerminalPath(location.pathname) && Boolean(activeTabId)
  const breadcrumb =
    isTerminalPath(location.pathname) && activeTabLabel
      ? {
          workspace: activeWorkspaceName ?? t('app.name'),
          tab: activeTabLabel,
        }
      : null

  if (isMobile) {
    return (
      <>
        <MobileToolbar
          currentPath={location.pathname}
          drawerOpen={mobileDrawerOpen}
          padForMacTrafficLights={padForMacTrafficLights}
          onDrawerOpenChange={setMobileDrawerOpen}
          onNavigate={path => {
            setMobileDrawerOpen(false)
            navigate(path)
          }}
          onBack={() => navigate(-1)}
        />
        {isTerminalPath(location.pathname) ? (
          <div
            className="flex h-11 shrink-0 items-center gap-1 border-b border-border/60 bg-background px-1"
            data-mobile-terminal-sessions
          >
            <div className="min-w-0 flex-1 overflow-hidden">
              <MenuTabs />
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="size-11 shrink-0 text-muted-foreground hover:text-foreground"
              aria-label={t('toolbar.newTab')}
              title={t('toolbar.newTab')}
              onClick={handleNewLocalTerminal}
              data-tauri-drag-region="false"
            >
              <Plus />
            </Button>
          </div>
        ) : null}
        {overlays}
      </>
    )
  }

  const isMac =
    typeof navigator !== 'undefined' && /mac|darwin/i.test(navigator.platform)
  const commandKeyLabel = isMac ? '⌘K' : 'Ctrl+K'

  return (
    <>
      <header
        className={cn(
          'flex h-11 shrink-0 items-center gap-2 border-b border-border/60 bg-background',
          padForMacTrafficLights ? 'pl-20 pr-3' : 'px-3',
        )}
        data-tauri-drag-region="deep"
      >
        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="size-8 text-muted-foreground hover:text-foreground"
            onClick={onToggleSidebar}
            aria-label={t('toolbar.toggleSidebar')}
            title={t('toolbar.toggleSidebar')}
            data-tauri-drag-region="false"
          >
            <PanelLeft />
          </Button>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            className="size-8 text-muted-foreground hover:text-foreground"
            onClick={() => navigate(-1)}
            aria-label={t('toolbar.back')}
            title={t('toolbar.back')}
            data-tauri-drag-region="false"
            data-testid="toolbar-back"
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-8 text-muted-foreground hover:text-foreground"
            onClick={() => navigate(1)}
            aria-label={t('toolbar.forward')}
            title={t('toolbar.forward')}
            data-tauri-drag-region="false"
            data-testid="toolbar-forward"
          >
            <ChevronRight />
          </Button>
        </div>

        {breadcrumb && (
          <div
            className="hidden min-w-0 shrink-0 items-center gap-1.5 text-xs text-muted-foreground xl:flex"
            data-testid="toolbar-breadcrumb"
            title={`${breadcrumb.workspace} / ${breadcrumb.tab}`}
          >
            <Folder className="size-4 shrink-0" />
            <span className="max-w-32 truncate">{breadcrumb.workspace}</span>
            <span className="text-muted-foreground/50">/</span>
            <span className="max-w-40 truncate font-medium text-foreground">
              {breadcrumb.tab}
            </span>
          </div>
        )}

        <Separator orientation="vertical" className="mx-1 h-5" />
        <div className="flex min-w-0 flex-1 items-center justify-center px-3">
          <Tooltip delayDuration={200}>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setCommandPaletteOpen(true)}
                aria-label={t('toolbar.commandPalette')}
                className="h-8 w-auto justify-start gap-2 px-2.5 text-muted-foreground hover:text-foreground xl:w-80"
                data-tauri-drag-region="false"
                data-testid="toolbar-command-search"
              >
                <Search />
                <span className="hidden min-w-0 flex-1 truncate text-left text-xs xl:inline">
                  {t('toolbar.commandPlaceholder')}
                </span>
                <kbd className="hidden h-5 items-center rounded border border-border/60 bg-secondary/50 px-1.5 font-mono text-[10px] text-muted-foreground lg:inline-flex">
                  {commandKeyLabel}
                </kbd>
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('toolbar.commandPalette')}</TooltipContent>
          </Tooltip>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {/* `WorkspaceSwitcher variant="vaults"` **is** the vault entry: it renders
              the cloud glyph and navigates to /vaults. Adding a second control next
              to it produced two doors to the same room in the first screenshot
              pass. */}
          <WorkspaceSwitcher variant="vaults" />
          {/* SFTP lives on the activity rail, one click away at all times. A second
              SFTP button here was the same room again — but the transfer badge had
              no other home, so this renders only while something is actually
              moving. An idle duplicate disappears; a running transfer keeps the
              one indicator that says it is running. */}
          {activeTransferCount > 0 && (
            <Tooltip delayDuration={200}>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="relative size-8 text-muted-foreground hover:text-foreground"
                  onClick={() => navigate('/sftp')}
                  aria-label={t('toolbar.sftpTransfers', {
                    count: activeTransferCount,
                  })}
                  data-tauri-drag-region="false"
                >
                  <FolderUp />
                  <CountBadge count={activeTransferCount} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {t('toolbar.sftpTransfers', { count: activeTransferCount })}
              </TooltipContent>
            </Tooltip>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 gap-1.5 px-2 text-muted-foreground hover:text-foreground"
                aria-label={t('toolbar.split')}
                disabled={!canSplit}
                data-tauri-drag-region="false"
                data-testid="toolbar-split"
              >
                <Columns2 />
                <span className="hidden text-xs xl:inline">
                  {t('toolbar.split')}
                </span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                disabled={!canSplit}
                onSelect={() =>
                  activeTabId && splitTab(activeTabId, 'horizontal')
                }
              >
                <Columns2 className="size-4" data-icon="inline-start" />
                {t('tabs.splitHorizontal')}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!canSplit}
                onSelect={() =>
                  activeTabId && splitTab(activeTabId, 'vertical')
                }
              >
                <Rows2 className="size-4" data-icon="inline-start" />
                {t('tabs.splitVertical')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Tooltip delayDuration={200}>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-8 text-muted-foreground hover:text-foreground"
                onClick={() => navigate('/settings')}
                aria-label={t('toolbar.settings')}
                data-tauri-drag-region="false"
                data-testid="toolbar-settings"
              >
                <Settings />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('toolbar.settings')}</TooltipContent>
          </Tooltip>
          <Tooltip delayDuration={200}>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="relative size-8 text-muted-foreground hover:text-foreground"
                onClick={() => setNotificationPanelOpen(true)}
                aria-label={t('toolbar.notifications')}
                data-tauri-drag-region="false"
              >
                <BellIcon />
                {unreadCount > 0 && <CountBadge count={unreadCount} />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('toolbar.notifications')}</TooltipContent>
          </Tooltip>
        </div>
      </header>
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border/60 bg-background px-3">
        <div className="flex min-w-0 flex-1 items-center gap-0.5">
          <MenuTabs />
          <Button
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 text-muted-foreground hover:text-foreground"
            title={t('toolbar.newTab')}
            onClick={handleNewLocalTerminal}
            data-tauri-drag-region="false"
          >
            <Plus />
          </Button>
        </div>
      </div>
      {overlays}
    </>
  )
}

function CountBadge({ count }: { count: number }) {
  return (
    <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-semibold leading-none text-primary-foreground">
      {count > 99 ? '99+' : count}
    </span>
  )
}

export default TopToolbar
