import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useWorkspaceStore } from '@/store/workspace'
import { CommandPaletteDialog } from './command-palette-dialog'
import type {
  CommandPaletteProps,
  PaletteTab,
  SearchResult,
} from './command-palette-types'
import { usePaletteSearch } from './use-palette-search'
import { usePaletteSearchers } from './use-palette-searchers'
import { usePaletteSelection } from './use-palette-selection'
import { usePaletteStaticResults } from './use-palette-static-results'
import { paletteKeyAction } from './command-palette-utils'

const CommandPalette: React.FC<CommandPaletteProps> = ({ open, onClose }) => {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResult[]>([])
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [activeTab, setActiveTab] = useState<PaletteTab>('all')
  const [loading, setLoading] = useState(false)
  const activeWorkspaceId = useWorkspaceStore(state => state.activeWorkspaceId)
  const inputRef = useRef<HTMLInputElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)
  const isOpenRef = useRef(false)
  const wasOpenRef = useRef(false)
  const openedFromRef = useRef<HTMLElement | null>(null)
  const {
    allTabs,
    openTabs,
    closedTabs,
    workspaceResults,
    quickActions,
    settingsResults,
  } = usePaletteStaticResults()
  const { searchHosts, sftpActions, searchSnippetsAction, searchHistory } =
    usePaletteSearchers()
  const performSearch = usePaletteSearch({
    query,
    activeTab,
    activeWorkspaceId: activeWorkspaceId ?? undefined,
    searchHosts,
    sftpActions,
    searchSnippets: searchSnippetsAction,
    searchHistory,
    quickActions,
    openTabs,
    closedTabs,
    workspaceResults,
    settingsResults,
    setResults,
    setSelectedIndex,
    setLoading,
  })
  const handleSelect = usePaletteSelection(onClose)

  useEffect(() => {
    if (!open) {
      isOpenRef.current = false
      wasOpenRef.current = false
      /*
       * The design's "Esc returns to the opener, and returning to the terminal
       * restores the active pane" has to be honoured by the dialog itself. Radix
       * restores the element that had focus before it opened; when the palette was
       * opened by a shortcut while the terminal was active, that element is the
       * terminal's helper textarea. A non-focusable opener (a window event) leaves
       * focus on `body`, so fall back to the active xterm input.
       */
      const opener = openedFromRef.current
      openedFromRef.current = null
      const restore =
        opener instanceof HTMLElement && document.contains(opener)
          ? opener
          : document.querySelector<HTMLElement>(
              '[data-testid="terminal-workbench"] .xterm-helper-textarea, .xterm-helper-textarea',
            )
      if (restore) requestAnimationFrame(() => restore.focus())
      return
    }
    // `performSearch` changes on every query; only the open transition may
    // reset the query. Resetting here on query changes made typing impossible.
    if (wasOpenRef.current) return
    wasOpenRef.current = true
    openedFromRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    isOpenRef.current = true
    setQuery('')
    setActiveTab('all')
    performSearch()
    setTimeout(() => inputRef.current?.focus(), 50)
  }, [open, performSearch])

  useEffect(() => {
    if (isOpenRef.current) performSearch()
  }, [query, activeTab, performSearch])
  useEffect(() => {
    const result = resultsRef.current?.querySelector<HTMLElement>(
      `[data-palette-result-index="${selectedIndex}"]`,
    )
    result?.scrollIntoView({ block: 'nearest' })
  }, [selectedIndex, results.length])

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      const action = paletteKeyAction(event)
      if (action.type === 'none') return
      event.preventDefault()
      switch (action.type) {
        case 'move':
          setSelectedIndex(index =>
            action.delta === 1
              ? Math.min(index + 1, results.length - 1)
              : Math.max(index - 1, 0),
          )
          break
        case 'select':
          if (results[selectedIndex]) handleSelect(results[selectedIndex])
          break
        case 'close':
          onClose()
          break
        case 'tab': {
          const tabs = allTabs.map(tab => tab.key)
          const index = tabs.indexOf(activeTab)
          setActiveTab(
            tabs[
              action.direction === -1
                ? (index - 1 + tabs.length) % tabs.length
                : (index + 1) % tabs.length
            ],
          )
        }
      }
    },
    [results, selectedIndex, handleSelect, onClose, allTabs, activeTab],
  )

  return (
    <CommandPaletteDialog
      open={open}
      onClose={onClose}
      inputRef={inputRef}
      resultsRef={resultsRef}
      query={query}
      setQuery={setQuery}
      activeTab={activeTab}
      setActiveTab={setActiveTab}
      allTabs={allTabs}
      results={results}
      selectedIndex={selectedIndex}
      setSelectedIndex={setSelectedIndex}
      loading={loading}
      onKeyDown={handleKeyDown}
      onSelect={handleSelect}
      t={t}
    />
  )
}

export default CommandPalette
