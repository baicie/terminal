import {
  createTerminalOutputHandle,
  type TerminalOutputHandle,
  type TerminalOutputTerminal,
} from './terminal-output-handle'

export interface TerminalOutputPane {
  tabId: string
  sessionId: string | null
  /** A new generation means a new publication (session or xterm instance). */
  generation: number
  handle: TerminalOutputHandle
}

const panes = new Map<string, TerminalOutputPane>()
const listeners = new Set<() => void>()
let nextGeneration = 0
let snapshot: readonly TerminalOutputPane[] = []

function refreshSnapshot(): void {
  snapshot = Object.freeze(
    [...panes.values()].sort((left, right) =>
      left.tabId.localeCompare(right.tabId),
    ),
  )
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch {
      // A broken logs subscriber must not break pane publication.
    }
  }
}

export function publishTerminalOutputPane(input: {
  tabId: string
  sessionId: string | null
  term: TerminalOutputTerminal
}): () => void {
  const previous = panes.get(input.tabId)
  const pane: TerminalOutputPane = {
    tabId: input.tabId,
    sessionId: input.sessionId,
    generation: (nextGeneration += 1),
    handle: createTerminalOutputHandle(input.term),
  }
  panes.set(input.tabId, pane)
  previous?.handle.dispose()
  refreshSnapshot()

  return () => {
    if (panes.get(input.tabId) !== pane) {
      pane.handle.dispose()
      return
    }
    panes.delete(input.tabId)
    pane.handle.dispose()
    refreshSnapshot()
  }
}

export function terminalOutputPanes(): readonly TerminalOutputPane[] {
  return snapshot
}

export function subscribeTerminalOutputPanes(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function __resetTerminalOutputPanesForTests(): void {
  for (const pane of panes.values()) pane.handle.dispose()
  panes.clear()
  listeners.clear()
  nextGeneration = 0
  snapshot = []
}
