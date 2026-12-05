import { useEffect, useReducer } from 'react'
import { subscribeTerminalSelection } from '@/features/terminal/services/terminal-selection'

/**
 * Re-render when the terminal's selection changes.
 *
 * `currentTerminalSelection()` returns a fresh object each call, so
 * `useSyncExternalStore` would loop on snapshot identity. A boolean tick is
 * enough: the caller reads the current value during the render it causes.
 */
export function useTerminalSelectionSubscription(enabled: boolean): void {
  const [, forceRender] = useReducer((value: number) => value + 1, 0)
  useEffect(() => {
    if (!enabled) return
    return subscribeTerminalSelection(() => forceRender())
  }, [enabled])
}
