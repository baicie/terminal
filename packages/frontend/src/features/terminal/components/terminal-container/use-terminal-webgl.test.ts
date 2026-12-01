// The WebGL addon's disposal must leave a renderer that can actually draw.
//
// ## The measured failure this exists for
//
// A real WebView terminal reported `hasRenderer: true` while its renderer had no row
// container, no selection container and no element — a blank screen that every
// "is a renderer installed?" check describes as healthy.
//
// `WebglAddon` swaps the DOM renderer out with `setRenderer(this._renderer)` and swaps it
// back on dispose, but that restore is guarded and only runs for a properly installed
// addon. A half-installed one leaves the swap in place.
//
// So `useTerminalWebgl`'s dispose now checks the renderer's **shape** afterwards and
// creates a DomRenderer when it is missing. These tests drive that check directly.

import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  disposeAddon: vi.fn(),
}))

vi.mock('@xterm/addon-webgl', () => ({
  WebglAddon: class {
    onContextLoss(_handler: () => void): void {
      // The hook registers a handler; these cases never fire it.
    }
    dispose(): void {
      mocks.disposeAddon()
    }
  },
}))

import { useTerminalWebgl } from './use-terminal-webgl'

/** A terminal whose `_core` reports the renderer shape the hook inspects. */
function fakeTerminal({ initial = null }: { initial?: object | null } = {}) {
  const state: { renderer: object | null } = { renderer: initial }
  const setRenderer = vi.fn((renderer: object) => {
    state.renderer = renderer
  })
  const createRenderer = vi.fn(() => ({ _rowContainer: {}, _selectionContainer: {} }))
  const loadAddon = vi.fn(() => {
    // The addon swaps in a renderer with no row container — the half-installed shape.
    state.renderer = { constructor: { name: 'WebglRenderer' } }
  })
  const terminal = {
    _core: {
      _store: { _isDisposed: false },
      _renderService: {
        hasRenderer: () => state.renderer !== null,
        _renderer: { value: state.renderer },
        setRenderer,
      },
      _createRenderer: createRenderer,
    },
    loadAddon,
  }
  // `_renderService._renderer.value` has to track the swap, so it is a getter.
  Object.defineProperty(terminal._core._renderService, '_renderer', {
    get: () => ({ value: state.renderer }),
  })
  return { terminal, state, setRenderer, createRenderer, loadAddon }
}

describe('useTerminalWebgl leaves a drawing renderer behind', () => {
  it('creates a DomRenderer when the addon left one that cannot draw', () => {
    const fake = fakeTerminal()
    const hook = renderHook(() =>
      useTerminalWebgl({
        term: fake.terminal as never,
        active: true,
        ready: true,
        refresh: vi.fn(),
      }),
    )
    /*
     * The addon swaps its own renderer in and the hook replaces it **immediately** —
     * waiting until unmount would leave the terminal blank for as long as the tab is
     * open, which is the measured defect.
     */
    expect(fake.loadAddon).toHaveBeenCalled()
    expect(fake.createRenderer).toHaveBeenCalled()
    const installed = fake.setRenderer.mock.calls.at(-1)?.[0] as { _rowContainer?: unknown }
    expect(installed._rowContainer).toBeDefined()

    hook.unmount()
    // Still drawable after the addon is dropped.
    const afterUnmount = fake.setRenderer.mock.calls.at(-1)?.[0] as { _rowContainer?: unknown }
    expect(afterUnmount._rowContainer).toBeDefined()
  })

  it('does not touch a terminal that was already disposed', () => {
    /*
     * The addon's own restore guard exists for a reason: writing to a disposed terminal
     * is worse than leaving it blank. The hook must respect the same boundary.
     */
    const fake = fakeTerminal()
    fake.terminal._core._store._isDisposed = true
    const hook = renderHook(() =>
      useTerminalWebgl({
        term: fake.terminal as never,
        active: true,
        ready: true,
        refresh: vi.fn(),
      }),
    )
    hook.unmount()
    expect(fake.createRenderer).not.toHaveBeenCalled()
  })

  it('leaves a healthy DomRenderer alone', () => {
    const healthy = { _rowContainer: {}, _selectionContainer: {} }
    const fake = fakeTerminal({ initial: healthy })
    // The hook skips the addon when the terminal already has a renderer installed by
    // someone else; this case asserts the check does not fire either.
    const hook = renderHook(() =>
      useTerminalWebgl({
        term: fake.terminal as never,
        active: false,
        ready: true,
        refresh: vi.fn(),
      }),
    )
    hook.unmount()
    expect(fake.setRenderer).not.toHaveBeenCalled()
  })
})

describe('the hook honours the renderer lifecycle', () => {
  it('a healthy WebGL renderer is left installed — the addon is not dropped', () => {
    /*
     * ## The regression this pins
     *
     * Under `_rowContainer !== undefined`, a working `WebglRenderer` was judged broken and
     * replaced on every tab, so WebGL never ran anywhere. The addon was disposed too, which
     * meant `onContextLoss` could never fire either.
     *
     * The fake below reports a renderer with a canvas in the terminal's screen element and
     * a live context — the shape a real `WebglRenderer` has. Nothing should replace it.
     */
    const screen = document.createElement('div')
    const canvas = document.createElement('canvas')
    screen.appendChild(canvas)
    const healthy = {
      constructor: { name: 'WebglRenderer' },
      _canvas: canvas,
      _gl: { isContextLost: () => false },
    }
    const setRenderer = vi.fn()
    const state: { renderer: object | null } = { renderer: null }
    const terminal = {
      _core: {
        _store: { _isDisposed: false },
        screenElement: screen,
        _renderService: {
          hasRenderer: () => state.renderer !== null,
          get _renderer() {
            return { value: state.renderer }
          },
          setRenderer,
        },
        _createRenderer: vi.fn(() => ({ _rowContainer: {}, _selectionContainer: {} })),
      },
      loadAddon: vi.fn(() => {
        state.renderer = healthy
      }),
    }
    const hook = renderHook(() =>
      useTerminalWebgl({
        term: terminal as never,
        active: true,
        ready: true,
        refresh: vi.fn(),
      }),
    )
    expect(terminal.loadAddon).toHaveBeenCalled()
    // The healthy renderer was NOT replaced.
    expect(setRenderer).not.toHaveBeenCalled()
    hook.unmount()
  })
})
