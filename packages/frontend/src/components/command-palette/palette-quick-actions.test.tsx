import { act, renderHook } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { afterEach, describe, expect, it } from 'vitest'
import { useAppStore } from '@/store/app'
import { usePaletteQuickActions } from './palette-quick-actions'

const t = ((key: string) => key) as TFunction
const initial = useAppStore.getState()

afterEach(() => {
  useAppStore.setState(initial, true)
})

function action(
  results: ReturnType<typeof usePaletteQuickActions>,
  id: string,
) {
  return results.find(result => result.id === id)!
}

describe('command palette action availability', () => {
  it('disables actions that need a terminal when none is active', () => {
    useAppStore.setState({ activeTabId: null })
    const { result } = renderHook(() => usePaletteQuickActions(t))

    for (const id of ['split-horizontal', 'split-vertical', 'open-inspector']) {
      expect(action(result.current, id).disabled, id).toBe(true)
      expect(action(result.current, id).disabledReason).toBe(
        'cmdPalette.unavailableNoActiveTab',
      )
    }
    // Commands that do not need a Pane stay available.
    expect(action(result.current, 'settings').disabled).toBeUndefined()
    expect(action(result.current, 'new-host').disabled).toBeUndefined()
  })

  it('enables Pane actions once a tab exists', () => {
    useAppStore.setState({ activeTabId: null })
    const { result } = renderHook(() => usePaletteQuickActions(t))
    act(() => {
      useAppStore.setState({ activeTabId: 'tab-1' })
    })

    expect(action(result.current, 'split-horizontal').disabled).toBeUndefined()
    expect(action(result.current, 'open-inspector').disabled).toBeUndefined()
  })
})
