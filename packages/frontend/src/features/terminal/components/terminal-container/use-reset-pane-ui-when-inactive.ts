import { useEffect } from 'react'
import type { TerminalPaneUi } from './use-terminal-pane-ui'

type PaneOverlays = Pick<
  TerminalPaneUi,
  'setIsFullscreen' | 'setSearchOpen' | 'setMobileMenuOpen'
>

/**
 * Leaving the terminal route closes overlays without touching the Pane's
 * session. Kept here so `container.tsx` remains wiring inside its line limit.
 */
export function useResetPaneUiWhenInactive(
  terminalIsActive: boolean,
  ui: PaneOverlays,
): void {
  useEffect(() => {
    if (terminalIsActive) return
    ui.setIsFullscreen(false)
    ui.setSearchOpen(false)
    ui.setMobileMenuOpen(false)
  }, [terminalIsActive, ui])
}
