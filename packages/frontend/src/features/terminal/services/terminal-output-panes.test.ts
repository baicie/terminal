import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  readTerminalDisplayLines,
  type TerminalOutputTerminal,
} from './terminal-output-handle'
import {
  __resetTerminalOutputPanesForTests,
  publishTerminalOutputPane,
  terminalOutputPanes,
} from './terminal-output-panes'

class FakeTerminal implements TerminalOutputTerminal {
  lines: { text: string; wrapped: boolean }[] = []
  writeCalls = 0
  private writeListeners = new Set<() => void>()
  private resizeListeners = new Set<() => void>()

  constructor(lines: string[] = []) {
    this.lines = lines.map(text => ({ text, wrapped: false }))
  }

  get buffer() {
    const lines = this.lines
    return {
      active: {
        get length() {
          return lines.length
        },
        getLine(index: number) {
          const line = lines[index]
          if (!line) return undefined
          return {
            isWrapped: line.wrapped,
            length: line.text.length,
            translateToString: () => line.text,
          }
        },
      },
    }
  }

  onWriteParsed(listener: () => void) {
    this.writeListeners.add(listener)
    return { dispose: () => this.writeListeners.delete(listener) }
  }

  onResize(listener: () => void) {
    this.resizeListeners.add(listener)
    return { dispose: () => this.resizeListeners.delete(listener) }
  }

  addLine(text: string, wrapped = false) {
    this.lines.push({ text, wrapped })
  }

  setLine(index: number, text: string) {
    this.lines[index] = { ...this.lines[index], text }
  }

  write() {
    this.writeCalls += 1
    throw new Error('the logs view must not write to the terminal')
  }

  emitWrite() {
    for (const listener of this.writeListeners) listener()
  }

  emitResize() {
    for (const listener of this.resizeListeners) listener()
  }

  listenerCount() {
    return this.writeListeners.size + this.resizeListeners.size
  }
}

beforeEach(() => {
  __resetTerminalOutputPanesForTests()
  vi.useRealTimers()
})

describe('L3 — read-only terminal output', () => {
  it('joins wrapped rows, skips blank rows, and keeps the start index', () => {
    const term = new FakeTerminal(['first', '', 'wrapped'])
    term.addLine(' tail')
    term.lines[3].wrapped = true

    const lines = readTerminalDisplayLines(term)
    expect(lines).toEqual([
      { index: 0, text: 'first' },
      { index: 2, text: 'wrapped tail' },
    ])
  })

  it('notifies lazily and stops after the last unsubscribe', async () => {
    const term = new FakeTerminal(['one'])
    const cleanup = publishTerminalOutputPane({
      tabId: 'tab-a',
      sessionId: 'session-a',
      term,
    })
    const [pane] = terminalOutputPanes()
    const listener = vi.fn()

    expect(term.listenerCount()).toBe(0)
    const unsubscribe = pane.handle.subscribe(listener)
    expect(term.listenerCount()).toBe(2)

    term.addLine('two')
    term.emitWrite()
    await Promise.resolve()
    expect(listener).toHaveBeenCalledTimes(1)
    expect(pane.handle.readLines().map(line => line.text)).toEqual([
      'one',
      'two',
    ])

    unsubscribe()
    expect(term.listenerCount()).toBe(0)
    term.addLine('three')
    term.emitWrite()
    await Promise.resolve()
    expect(listener).toHaveBeenCalledTimes(1)

    cleanup()
  })

  it('publishes separate panes, generations and markers without writing', () => {
    const first = new FakeTerminal(['alpha marker'])
    const second = new FakeTerminal(['beta marker'])
    const cleanupFirst = publishTerminalOutputPane({
      tabId: 'tab-a',
      sessionId: 'session-a',
      term: first,
    })
    publishTerminalOutputPane({
      tabId: 'tab-b',
      sessionId: 'session-b',
      term: second,
    })

    const panes = terminalOutputPanes()
    expect(panes.map(pane => pane.tabId)).toEqual(['tab-a', 'tab-b'])
    expect(panes[0].handle.readLines()[0].text).toBe('alpha marker')
    expect(panes[1].handle.readLines()[0].text).toBe('beta marker')
    expect(panes[0].generation).not.toBe(panes[1].generation)

    cleanupFirst()
    expect(terminalOutputPanes().map(pane => pane.tabId)).toEqual(['tab-b'])
    expect(first.writeCalls).toBe(0)
    expect(second.writeCalls).toBe(0)
  })

  it('keeps a redraw on the same line id', () => {
    const term = new FakeTerminal(['progress 10%'])
    publishTerminalOutputPane({
      tabId: 'tab-a',
      sessionId: 'session-a',
      term,
    })
    const [pane] = terminalOutputPanes()
    const before = pane.handle.readLines()
    term.setLine(0, 'progress 90%')
    const after = pane.handle.readLines()

    expect(before[0].index).toBe(after[0].index)
    expect(before[0].text).toBe('progress 10%')
    expect(after[0].text).toBe('progress 90%')
  })

  it('replaces a republished pane with a new generation', () => {
    const first = new FakeTerminal(['old'])
    const second = new FakeTerminal(['new'])
    const cleanupFirst = publishTerminalOutputPane({
      tabId: 'tab-a',
      sessionId: 'session-a',
      term: first,
    })
    const oldGeneration = terminalOutputPanes()[0].generation

    const cleanupSecond = publishTerminalOutputPane({
      tabId: 'tab-a',
      sessionId: 'session-b',
      term: second,
    })
    const replacement = terminalOutputPanes()[0]
    expect(replacement.generation).not.toBe(oldGeneration)
    expect(replacement.sessionId).toBe('session-b')
    expect(replacement.handle.readLines()[0].text).toBe('new')

    cleanupFirst()
    expect(terminalOutputPanes()[0].generation).toBe(replacement.generation)
    cleanupSecond()
    expect(terminalOutputPanes()).toHaveLength(0)
  })
})
