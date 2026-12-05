import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { TerminalOutputTerminal } from '@/features/terminal/services/terminal-output-handle'
import {
  __resetTerminalOutputPanesForTests,
  publishTerminalOutputPane,
} from '@/features/terminal/services/terminal-output-panes'
import { useAppStore } from '@/store/app'
import { SessionLogsPanel } from './session-logs-panel'

class FakeTerminal implements TerminalOutputTerminal {
  lines: { text: string; wrapped: boolean }[] = []
  writeCalls = 0
  private writeListeners = new Set<() => void>()
  private resizeListeners = new Set<() => void>()

  constructor(lines: string[]) {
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

  addLine(text: string) {
    this.lines.push({ text, wrapped: false })
  }

  write() {
    this.writeCalls += 1
    throw new Error('the logs view must not write to the terminal')
  }

  emitWrite() {
    for (const listener of this.writeListeners) listener()
  }

  listenerCount() {
    return this.writeListeners.size + this.resizeListeners.size
  }
}

function renderPanel() {
  return render(<SessionLogsPanel />)
}

function choosePane(name: RegExp) {
  fireEvent.click(screen.getByRole('combobox'))
  fireEvent.click(screen.getByRole('option', { name }))
}

beforeEach(() => {
  __resetTerminalOutputPanesForTests()
  useAppStore.setState({
    tabs: [
      { id: 'tab-a', label: 'Pane A', title: 'Pane A', type: 'remote' },
      { id: 'tab-b', label: 'Pane B', title: 'Pane B', type: 'remote' },
    ],
  })
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    configurable: true,
    value: () => undefined,
  })
})

describe('L3 — explicit session viewing', () => {
  it('allows an open pane before a backend session id is assigned', async () => {
    const term = new FakeTerminal(['local marker'])
    publishTerminalOutputPane({
      tabId: 'tab-a',
      sessionId: null,
      term,
    })
    renderPanel()
    choosePane(/Pane A/)
    fireEvent.click(screen.getByRole('button', { name: 'Start viewing' }))
    expect(await screen.findByText('local marker')).toBeTruthy()
  })

  it('keeps two panes separate, clears on target switch, and releases on stop', async () => {
    const first = new FakeTerminal(['alpha marker'])
    const second = new FakeTerminal(['beta marker'])
    publishTerminalOutputPane({
      tabId: 'tab-a',
      sessionId: 'sess-a',
      term: first,
    })
    publishTerminalOutputPane({
      tabId: 'tab-b',
      sessionId: 'sess-b',
      term: second,
    })
    renderPanel()

    expect(
      screen.getByText(
        'Session output stays off until you choose an open pane and start viewing.',
      ),
    ).toBeTruthy()

    choosePane(/Pane A/)
    fireEvent.click(screen.getByRole('button', { name: 'Start viewing' }))
    expect(await screen.findByText('alpha marker')).toBeTruthy()
    expect(screen.queryByText('beta marker')).toBeNull()

    choosePane(/Pane B/)
    expect(screen.queryByText('alpha marker')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Start viewing' }))
    expect(await screen.findByText('beta marker')).toBeTruthy()
    expect(screen.queryByText('alpha marker')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    await waitFor(() => {
      expect(screen.queryByTestId('virtual-log-row')).toBeNull()
    })
    expect(first.listenerCount()).toBe(0)
    expect(second.listenerCount()).toBe(0)
    expect(first.writeCalls).toBe(0)
    expect(second.writeCalls).toBe(0)
  })

  it('clears the target when the pane reconnects with a new generation', async () => {
    const first = new FakeTerminal(['alpha marker'])
    publishTerminalOutputPane({
      tabId: 'tab-a',
      sessionId: 'sess-a',
      term: first,
    })
    renderPanel()
    choosePane(/Pane A/)
    fireEvent.click(screen.getByRole('button', { name: 'Start viewing' }))
    expect(await screen.findByText('alpha marker')).toBeTruthy()

    const reconnected = new FakeTerminal(['alpha fresh'])
    publishTerminalOutputPane({
      tabId: 'tab-a',
      sessionId: 'sess-a2',
      term: reconnected,
    })

    await waitFor(() => {
      expect(screen.queryByText('alpha marker')).toBeNull()
      expect(screen.getByRole('button', { name: 'Start viewing' })).toBeTruthy()
    })
  })

  it('pauses follow on scroll and reports new lines until resumed', async () => {
    const term = new FakeTerminal(['alpha one'])
    publishTerminalOutputPane({
      tabId: 'tab-a',
      sessionId: 'sess-a',
      term,
    })
    renderPanel()
    choosePane(/Pane A/)
    fireEvent.click(screen.getByRole('button', { name: 'Start viewing' }))
    expect(await screen.findByText('alpha one')).toBeTruthy()

    const scroller = screen.getByTestId('virtual-log-scroll')
    Object.defineProperty(scroller, 'scrollHeight', {
      configurable: true,
      value: 1000,
    })
    Object.defineProperty(scroller, 'clientHeight', {
      configurable: true,
      value: 200,
    })
    scroller.scrollTop = 100
    fireEvent.scroll(scroller)

    term.addLine('alpha two')
    term.emitWrite()

    expect(
      await screen.findByRole('button', { name: '1 new line' }),
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '1 new line' }))
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '1 new line' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Following' })).toBeTruthy()
    })
  })

  it('releases the xterm subscription when the panel unmounts', async () => {
    const term = new FakeTerminal(['alpha marker'])
    publishTerminalOutputPane({
      tabId: 'tab-a',
      sessionId: 'sess-a',
      term,
    })
    const { unmount } = renderPanel()
    choosePane(/Pane A/)
    fireEvent.click(screen.getByRole('button', { name: 'Start viewing' }))
    expect(await screen.findByText('alpha marker')).toBeTruthy()
    expect(term.listenerCount()).toBe(2)

    unmount()

    expect(term.listenerCount()).toBe(0)
  })
})
