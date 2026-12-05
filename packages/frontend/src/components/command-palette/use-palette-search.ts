import { useCallback, useRef } from 'react'
import {
  fuzzyMatch,
  sortPaletteResultsByType,
} from './command-palette-utils'
import type { PaletteTab, SearchResult } from './command-palette-types'

interface PaletteSearchOptions {
  query: string
  activeTab: PaletteTab
  activeWorkspaceId?: string
  searchHosts: (query: string) => SearchResult[]
  sftpActions: (query: string) => SearchResult[]
  searchSnippets: (query: string) => Promise<SearchResult[]>
  searchHistory: (query: string) => Promise<SearchResult[]>
  quickActions: SearchResult[]
  openTabs: SearchResult[]
  closedTabs: SearchResult[]
  workspaceResults: SearchResult[]
  settingsResults: SearchResult[]
  setResults: (results: SearchResult[]) => void
  setSelectedIndex: (index: number) => void
  setLoading: (loading: boolean) => void
}

export function usePaletteSearch(options: PaletteSearchOptions) {
  const {
    query,
    activeTab,
    activeWorkspaceId,
    searchHosts,
    sftpActions,
    searchSnippets,
    searchHistory,
    quickActions,
    openTabs,
    closedTabs,
    workspaceResults,
    settingsResults,
    setResults,
    setSelectedIndex,
    setLoading,
  } = options
  // A query typed while a previous snippet/history read is in flight must not see
  // the old answer replace the new one. Every invocation claims a generation; only
  // the latest one may publish results or clear loading.
  const generation = useRef(0)
  return useCallback(async () => {
    const current = ++generation.current
    setLoading(true)
    try {
      const [snippets, history] = await Promise.all([
        searchSnippets(query),
        searchHistory(query),
      ])
      let filtered: SearchResult[]
      if (activeTab === 'all') {
        filtered = [
          ...quickActions,
          ...searchHosts(query),
          ...sftpActions(query),
          ...snippets,
          ...history,
          ...openTabs,
          ...closedTabs,
          ...workspaceResults.filter(
            result => result.id !== activeWorkspaceId,
          ),
          ...settingsResults,
        ]
          .filter(
            result =>
              !query ||
              fuzzyMatch(query, result.title) ||
              fuzzyMatch(query, result.description ?? ''),
          )
          .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
          .slice(0, 20)
      } else if (activeTab === 'hosts') filtered = searchHosts(query)
      else if (activeTab === 'sftp') filtered = sftpActions(query)
      else if (activeTab === 'snippets') filtered = snippets
      else if (activeTab === 'history') filtered = history
      else if (activeTab === 'tabs')
        filtered = [
          ...openTabs.filter(
            result => !query || fuzzyMatch(query, result.title),
          ),
          ...closedTabs.filter(
            result => !query || fuzzyMatch(query, result.title),
          ),
        ]
      else if (activeTab === 'workspaces')
        filtered = workspaceResults.filter(
          result => result.id !== activeWorkspaceId,
        )
      else if (activeTab === 'settings')
        filtered = settingsResults.filter(
          result =>
            !query ||
            fuzzyMatch(query, result.title) ||
            fuzzyMatch(query, result.description ?? ''),
        )
      else
        filtered = quickActions.filter(
          result => !query || fuzzyMatch(query, result.title),
        )
      filtered = sortPaletteResultsByType(filtered)
      if (generation.current !== current) return
      setResults(filtered)
      setSelectedIndex(0)
    } catch (error) {
      if (generation.current !== current) return
      // A failed snippet/history read must not leave the previous query's rows on
      // screen, and must not reject into the caller (the event handler would drop
      // it as an unhandled rejection). The error text is not logged: a search
      // query or backend message may contain user data.
      setResults([])
      setSelectedIndex(0)
      console.error(
        'Command palette search failed',
        error instanceof Error ? error.name : 'unknown error',
      )
    } finally {
      if (generation.current === current) setLoading(false)
    }
  }, [
    query,
    activeTab,
    activeWorkspaceId,
    searchHosts,
    sftpActions,
    searchSnippets,
    searchHistory,
    quickActions,
    openTabs,
    closedTabs,
    workspaceResults,
    settingsResults,
    setResults,
    setSelectedIndex,
    setLoading,
  ])
}
