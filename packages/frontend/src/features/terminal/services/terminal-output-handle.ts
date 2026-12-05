/**
 * Read-only view of the lines xterm has already parsed for one Pane.
 *
 * The logs view must never become a second output consumer: subscribing here
 * only observes `onWriteParsed`/`onResize`, reads the active buffer, and never
 * calls `write`, `input`, `ack` or any session command.
 */
export interface TerminalOutputLine {
  /** Absolute xterm buffer index; a redraw of the same row keeps this id. */
  index: number
  text: string
}

interface TerminalOutputBufferLine {
  readonly isWrapped: boolean
  readonly length: number
  translateToString(trimRight?: boolean): string
}

export interface TerminalOutputTerminal {
  readonly buffer: {
    readonly active: {
      readonly length: number
      getLine(index: number): TerminalOutputBufferLine | undefined
    }
  }
  onWriteParsed(listener: () => void): { dispose(): void }
  onResize?(listener: () => void): { dispose(): void }
}

export interface TerminalOutputHandle {
  readLines(): TerminalOutputLine[]
  subscribe(listener: () => void): () => void
  dispose(): void
}

const MAX_PHYSICAL_LINES = 2_000

/**
 * Turn the active xterm buffer into logical display lines.
 *
 * Wrapped physical rows are joined under the first row's index, so a line that
 * reflows after a resize still has one stable identity for the log view. Empty
 * rows are omitted; they carry no output.
 */
export function readTerminalDisplayLines(
  term: TerminalOutputTerminal,
  maxPhysicalLines = MAX_PHYSICAL_LINES,
): TerminalOutputLine[] {
  const buffer = term.buffer.active
  const start = Math.max(0, buffer.length - maxPhysicalLines)
  const lines: TerminalOutputLine[] = []

  for (let index = start; index < buffer.length; index += 1) {
    const line = buffer.getLine(index)
    if (!line) continue
    const text = line.translateToString(true)
    if (line.isWrapped && lines.length > 0) {
      lines[lines.length - 1].text += text
      continue
    }
    lines.push({ index, text })
  }

  return lines.filter(line => line.text !== '')
}

export function createTerminalOutputHandle(
  term: TerminalOutputTerminal,
): TerminalOutputHandle {
  const listeners = new Set<() => void>()
  let writeSubscription: { dispose(): void } | null = null
  let resizeSubscription: { dispose(): void } | null = null
  let scheduled = false
  let disposed = false

  const notify = () => {
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      for (const listener of [...listeners]) {
        try {
          listener()
        } catch {
          // One broken observer must not stop the other or the terminal.
        }
      }
    })
  }

  const detach = () => {
    writeSubscription?.dispose()
    resizeSubscription?.dispose()
    writeSubscription = null
    resizeSubscription = null
  }

  const attach = () => {
    if (writeSubscription !== null) return
    writeSubscription = term.onWriteParsed(notify)
    resizeSubscription = term.onResize?.(notify) ?? null
  }

  return {
    readLines() {
      try {
        return readTerminalDisplayLines(term)
      } catch {
        return []
      }
    },

    subscribe(listener) {
      if (disposed) return () => undefined
      listeners.add(listener)
      attach()
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) detach()
      }
    },

    dispose() {
      disposed = true
      listeners.clear()
      detach()
    },
  }
}
