import { useEffect, useState } from 'react'
import type { LogEntry } from '@/features/app-logs/log-entry'
import { sessionLinesToLogEntries } from '@/features/app-logs/session-log-lines'
import type { TerminalOutputPane } from '@/features/terminal/services/terminal-output-panes'

export function lastSessionLineIndex(
  entries: readonly LogEntry[],
): number | null {
  const id = entries.at(-1)?.id
  const match = /^line-(\d+)$/.exec(id ?? '')
  return match ? Number(match[1]) : null
}

export function useSessionLogEntries(
  pane: TerminalOutputPane | null,
): LogEntry[] {
  const key = pane ? `${pane.tabId}:${pane.generation}` : ''
  const [state, setState] = useState<{ key: string; entries: LogEntry[] }>({
    key: '',
    entries: [],
  })

  useEffect(() => {
    if (!pane) return
    let lastSignature = ''
    const capture = () => {
      const entries = sessionLinesToLogEntries(
        pane.handle.readLines(),
        pane.sessionId,
      )
      const signature = entries
        .map(entry => `${entry.id}\u0000${entry.summary}`)
        .join('\u0001')
      if (signature === lastSignature) return
      lastSignature = signature
      setState({ key, entries })
    }
    capture()
    return pane.handle.subscribe(capture)
  }, [pane, key])

  return state.key === key ? state.entries : []
}
