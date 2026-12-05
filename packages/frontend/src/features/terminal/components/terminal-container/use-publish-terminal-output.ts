import { useEffect } from 'react'
import type { Terminal as TerminalComponent } from '@baicie/xterm'
import { publishTerminalOutputPane } from '@/features/terminal/services/terminal-output-panes'

interface Options {
  tabId: string
  term: TerminalComponent | null
  sessionId: string | null
}

/**
 * Publish the Pane's xterm as a read-only output source for the logs view.
 *
 * Publication is keyed by the xterm instance and backend session: a reconnect
 * creates a new generation, and a logs view bound to the old one clears rather
 * than mixing two sessions' output.
 */
export function usePublishTerminalOutput({
  tabId,
  term,
  sessionId,
}: Options): void {
  useEffect(() => {
    if (!term) return
    return publishTerminalOutputPane({ tabId, sessionId, term })
  }, [tabId, term, sessionId])
}
