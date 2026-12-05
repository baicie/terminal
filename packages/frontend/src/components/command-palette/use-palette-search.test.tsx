import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SearchResult } from './command-palette-types'
import { usePaletteSearch } from './use-palette-search'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(next => {
    resolve = next
  })
  return { promise, resolve }
}

function snippet(id: string, title: string): SearchResult {
  return {
    id,
    type: 'snippet',
    title,
    icon: null,
    data: {},
  }
}

const empty = () => []

describe('command palette search generations', () => {
  it('keeps quick actions searchable when a query is typed', async () => {
    const setResults = vi.fn()
    const quickAction = {
      id: 'new-local',
      type: 'action' as const,
      title: 'New Local Terminal',
      icon: null,
      data: { action: 'new-local' },
    }
    const { result } = renderHook(() =>
      usePaletteSearch({
        activeTab: 'all',
        activeWorkspaceId: undefined,
        query: 'local',
        searchHosts: empty,
        sftpActions: empty,
        searchSnippets: async () => [],
        searchHistory: async () => [],
        quickActions: [quickAction],
        openTabs: [],
        closedTabs: [],
        workspaceResults: [],
        settingsResults: [],
        setResults,
        setSelectedIndex: vi.fn(),
        setLoading: vi.fn(),
      }),
    )

    await act(async () => {
      await result.current()
    })

    expect(setResults).toHaveBeenLastCalledWith([quickAction])
  })

  it('a slow result for an older query cannot overwrite the current one', async () => {
    const first = deferred<SearchResult[]>()
    const second = deferred<SearchResult[]>()
    const setResults = vi.fn()
    const searchSnippets = vi.fn((query: string) =>
      query === 'a' ? first.promise : second.promise,
    )
    const options = {
      activeWorkspaceId: undefined,
      searchHosts: empty,
      sftpActions: empty,
      searchSnippets,
      searchHistory: async () => [],
      quickActions: [],
      openTabs: [],
      closedTabs: [],
      workspaceResults: [],
      settingsResults: [],
      setResults,
      setSelectedIndex: vi.fn(),
      setLoading: vi.fn(),
    }

    const { result, rerender } = renderHook(
      ({ query }: { query: string }) =>
        usePaletteSearch({
          ...options,
          query,
          activeTab: 'snippets',
        }),
      { initialProps: { query: 'a' } },
    )

    let older: Promise<void>
    act(() => {
      older = result.current()
    })

    rerender({ query: 'b' })
    let current: Promise<void>
    act(() => {
      current = result.current()
    })

    const newest = [snippet('new', 'New result')]
    second.resolve(newest)
    await act(async () => {
      await current!
    })
    expect(setResults).toHaveBeenLastCalledWith(newest)

    // The older request finishes last. It must not replace the answer now on screen.
    first.resolve([snippet('old', 'Old result')])
    await act(async () => {
      await older!
    })
    expect(setResults).toHaveBeenLastCalledWith(newest)
    expect(setResults).not.toHaveBeenCalledWith([snippet('old', 'Old result')])
  })

  it('clears stale rows and settles loading when a search rejects', async () => {
    const setResults = vi.fn()
    const setLoading = vi.fn()
    const options = {
      activeWorkspaceId: undefined,
      searchHosts: empty,
      sftpActions: empty,
      searchSnippets: async () => {
        throw new Error('database unavailable')
      },
      searchHistory: async () => [],
      quickActions: [],
      openTabs: [],
      closedTabs: [],
      workspaceResults: [],
      settingsResults: [],
      setResults,
      setSelectedIndex: vi.fn(),
      setLoading,
    }
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { result } = renderHook(() =>
      usePaletteSearch({
        ...options,
        query: 'anything',
        activeTab: 'all',
      }),
    )

    await act(async () => {
      await result.current()
    })

    expect(setResults).toHaveBeenLastCalledWith([])
    expect(setLoading).toHaveBeenLastCalledWith(false)
    expect(error).toHaveBeenCalledWith(
      'Command palette search failed',
      'Error',
    )
    error.mockRestore()
  })
})
