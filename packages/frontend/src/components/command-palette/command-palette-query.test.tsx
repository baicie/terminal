import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import CommandPalette from './index'

const mocks = vi.hoisted(() => ({
  searchHosts: vi.fn(() => []),
}))

vi.mock('@/store/workspace', () => ({
  useWorkspaceStore: (
    selector: (state: { activeWorkspaceId: null }) => unknown,
  ) => selector({ activeWorkspaceId: null }),
}))

vi.mock('./use-palette-searchers', () => ({
  usePaletteSearchers: () => ({
    searchHosts: mocks.searchHosts,
    sftpActions: () => [],
    searchSnippetsAction: async () => [],
    searchHistory: async () => [],
  }),
}))

vi.mock('./use-palette-static-results', () => ({
  usePaletteStaticResults: () => ({
    allTabs: [{ key: 'all', label: 'All', icon: null }],
    openTabs: [],
    closedTabs: [],
    workspaceResults: [],
    quickActions: [],
    settingsResults: [],
  }),
}))

describe('command palette query lifecycle', () => {
  it('returns focus to the element that opened it', async () => {
    const terminalInput = document.createElement('textarea')
    terminalInput.className = 'xterm-helper-textarea'
    document.body.appendChild(terminalInput)
    terminalInput.focus()
    expect(document.activeElement).toBe(terminalInput)

    const { rerender } = render(
      <MemoryRouter>
        <CommandPalette open onClose={vi.fn()} />
      </MemoryRouter>,
    )
    rerender(
      <MemoryRouter>
        <CommandPalette open={false} onClose={vi.fn()} />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(document.activeElement).toBe(terminalInput)
    })
    terminalInput.remove()
  })

  it('keeps typed text and searches the current query after opening', async () => {
    render(
      <MemoryRouter>
        <CommandPalette open onClose={vi.fn()} />
      </MemoryRouter>,
    )

    const input = screen.getByRole('textbox')
    fireEvent.change(input, { target: { value: 'abc' } })

    await waitFor(() => {
      expect(mocks.searchHosts).toHaveBeenCalledWith('abc')
    })
    expect((input as HTMLInputElement).value).toBe('abc')
  })
})
