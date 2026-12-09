import type { SplitGroup, Tab } from '@/types'
import { create } from 'zustand'
import { DEFAULT_APP_THEME } from '@/utils/appearance-defaults'
import {
  getTemporaryTerminalProfile,
  removeTemporaryTerminalProfile,
} from '@/features/terminal/services/temporary-terminal-profiles'
import { getAppSettings as getAppSettingsFromDb } from '@/service/database'
import {
  createUniqueTerminalId,
  leaveTerminalSplit,
  moveTerminalTab,
  normalizeTerminalLayout,
  removeTerminalTab,
  resizeTerminalSplit,
  splitTerminalTab,
} from './app-terminal-layout'
import { migrateLayoutVisibility } from '@/service/workspace-layout-version'
import {
  leftPanelForRestoredVisibility,
  toggleLeftPanel,
  withLeftPanel,
  type LeftPanelMode,
} from './left-panel-state'

type NewTab = Omit<Tab, 'id'>
type RestorableLayout = {
  tabs: Tab[]
  splitGroups: SplitGroup[]
  activeTabId: string | null
  sidebarVisible: boolean
  /**
   * On-disk schema version, carried through so the visibility decision can tell
   * a pre-rail default from a preference. Absent means legacy — see
   * `service/workspace-layout-version.ts`.
   */
  layoutVersion?: number
}

function hasMissingTemporaryProfile(tab: unknown): boolean {
  if (!tab || typeof tab !== 'object') return false
  const profileId = (tab as Partial<Tab>).profileId
  if (profileId === undefined) return false
  return (
    typeof profileId !== 'string' ||
    profileId.length === 0 ||
    !getTemporaryTerminalProfile(profileId)
  )
}

function releaseUnreferencedTemporaryProfiles(
  previousTabs: Tab[],
  nextTabs: Tab[],
): void {
  const retainedProfileIds = new Set(
    nextTabs.flatMap(tab => (tab.profileId ? [tab.profileId] : [])),
  )
  for (const tab of previousTabs) {
    if (tab.profileId && !retainedProfileIds.has(tab.profileId)) {
      removeTemporaryTerminalProfile(tab.profileId)
    }
  }
}

export interface RecentlyClosedTab {
  id: string
  label: string
  type: 'local' | 'remote' | 'serial'
  hostId?: string
  serialSessionId?: string
  serialConfig?: { port: string; baudRate: number }
  closedAt: number
}

export type AppThemeMode = 'light' | 'dark' | 'system'

export interface AppState {
  config: Record<string, unknown>
  theme: AppThemeMode
  language: string
  tabs: Tab[]
  splitGroups: SplitGroup[]
  activeTabId: string | null
  sidebarVisible: boolean
  /** Which panel occupies the left column. See `left-panel-state.ts`. */
  leftPanel: LeftPanelMode
  setLeftPanel: (panel: LeftPanelMode) => void
  recentlyClosedTabs: RecentlyClosedTab[]
  setTheme: (theme: AppThemeMode) => void
  setLanguage: (language: string) => void
  hydrateFromDatabase: () => Promise<boolean>
  restoreLayout: (layout: RestorableLayout) => void
  addTab: (tab: NewTab) => Tab
  removeTab: (id: string) => void
  splitTab: (id: string, direction: 'horizontal' | 'vertical') => string | null
  resizeSplit: (splitId: string, sizes: [number, number]) => void
  moveTab: (tabId: string, direction: 'left' | 'right') => void
  removeTabFromSplit: (tabId: string) => void
  closeSplit: (tabId: string) => void
  setActiveTab: (id: string) => void
  updateTab: (id: string, updates: Partial<Tab>) => void
  toggleSidebar: () => void
  setConfig: (config: Record<string, unknown>) => void
  queryConfig: () => Promise<void>
  reopenTab: (closedTab: RecentlyClosedTab) => Tab
}

export const useAppStore = create<AppState>((set, get) => ({
  config: {},
  theme: DEFAULT_APP_THEME,
  language: 'en',
  tabs: [],
  splitGroups: [],
  activeTabId: null,
  // The activity rail is now the permanent navigation. The detailed sidebar is
  // an optional panel the user opens, so the terminal gets its width by default.
  sidebarVisible: false,
  leftPanel: 'none',
  recentlyClosedTabs: [],

  setTheme(theme) {
    set({ theme })
  },

  setLanguage(language) {
    set({ language })
  },

  async hydrateFromDatabase(): Promise<boolean> {
    try {
      const s = await getAppSettingsFromDb()
      set({
        theme: s.theme,
        language: s.language,
        config: s as unknown as Record<string, unknown>,
      })
      return true
    } catch (e) {
      // Theme, language and every persisted preference come from this single
      // read. Returning false lets the caller tell the user their settings were
      // not restored, instead of leaving the app looking healthy while their
      // preferences silently reset to defaults.
      console.error('hydrateFromDatabase failed:', e)
      return false
    }
  },

  restoreLayout(layout) {
    const previousTabs = get().tabs
    const restorableTabs = Array.isArray(layout.tabs)
      ? layout.tabs.filter(tab => !hasMissingTemporaryProfile(tab))
      : []
    const normalizedLayout = normalizeTerminalLayout({
      ...layout,
      tabs: restorableTabs,
    })
    // Versioned, not raw: a pre-rail layout always says `true`. See
    // `service/workspace-layout-version.ts`.
    const visibility = migrateLayoutVisibility(layout)
    set({
      ...normalizedLayout,
      sidebarVisible: visibility.sidebarVisible,
      leftPanel: leftPanelForRestoredVisibility(visibility.sidebarVisible),
    })
    releaseUnreferencedTemporaryProfiles(previousTabs, normalizedLayout.tabs)
  },

  addTab(tab) {
    const state = get()
    const id = createUniqueTerminalId(tab.type, [
      ...state.tabs.map(item => item.id),
      ...state.recentlyClosedTabs.map(item => item.id),
    ])
    const newTab: Tab = { ...tab, id }
    set(state => ({
      tabs: [...state.tabs, newTab],
      activeTabId: id,
    }))
    return newTab
  },

  removeTab(id) {
    const { tabs, splitGroups, activeTabId } = get()
    const tab = tabs.find(item => item.id === id)
    if (!tab) return
    const layout = removeTerminalTab({ tabs, splitGroups, activeTabId }, id)
    if (!layout) return

    const closedTab: RecentlyClosedTab = {
      id: tab.id,
      label: tab.label,
      type: tab.type,
      hostId: tab.hostId,
      serialSessionId: tab.serialSessionId,
      serialConfig: tab.serialConfig,
      closedAt: Date.now(),
    }

    set(state => ({
      ...layout,
      recentlyClosedTabs: tab.profileId || tab.type === 'serial'
        ? state.recentlyClosedTabs
        : [closedTab, ...state.recentlyClosedTabs].slice(0, 10),
    }))
    releaseUnreferencedTemporaryProfiles(tabs, layout.tabs)
  },

  splitTab(id, direction) {
    const { tabs, splitGroups, activeTabId } = get()
    const layout = splitTerminalTab(
      { tabs, splitGroups, activeTabId },
      id,
      direction,
    )
    if (!layout) return null
    const { newTabId, ...nextState } = layout
    set(nextState)
    return newTabId
  },

  resizeSplit(splitId, sizes) {
    set(state => ({
      splitGroups: resizeTerminalSplit(state.splitGroups, splitId, sizes),
    }))
  },

  moveTab(tabId, direction) {
    set(state => ({ tabs: moveTerminalTab(state.tabs, tabId, direction) }))
  },

  removeTabFromSplit(tabId) {
    const { tabs, splitGroups } = get()
    const layout = leaveTerminalSplit(tabs, splitGroups, tabId)
    if (layout) set(layout)
  },

  closeSplit(tabId) {
    const { tabs, splitGroups } = get()
    const layout = leaveTerminalSplit(tabs, splitGroups, tabId)
    if (layout) set(layout)
  },

  setActiveTab(id) {
    set({ activeTabId: id })
  },

  updateTab(id, updates) {
    set(state => ({
      tabs: state.tabs.map(t => (t.id === id ? { ...t, ...updates } : t)),
    }))
  },

  toggleSidebar() {
    // The rail's toggle opens the *explorer* — the daily-use panel — and closing
    // it closes whichever panel is open. The full navigation sidebar is reached by
    // its own rail entry, so `⌘B` can never produce two columns.
    set(state => toggleLeftPanel(state.leftPanel))
  },

  setLeftPanel(panel) {
    set(withLeftPanel(panel))
  },

  setConfig(config) {
    set({ config })
  },

  async queryConfig() {
    try {
      const res = await getAppSettingsFromDb()
      set({ config: res as unknown as Record<string, unknown> })
    } catch {
      // ignore
    }
  },

  reopenTab(closedTab) {
    const state = get()
    const newId = createUniqueTerminalId(closedTab.type, [
      ...state.tabs.map(item => item.id),
      ...state.recentlyClosedTabs.map(item => item.id),
    ])
    const restoredTab: Tab = {
      id: newId,
      label: closedTab.label,
      type: closedTab.type,
      hostId: closedTab.hostId,
      serialSessionId: closedTab.serialSessionId,
      serialConfig: closedTab.serialConfig,
    }
    set(state => ({
      tabs: [...state.tabs, restoredTab],
      activeTabId: newId,
      recentlyClosedTabs: state.recentlyClosedTabs.filter(
        t => t.id !== closedTab.id,
      ),
    }))
    return restoredTab
  },
}))
