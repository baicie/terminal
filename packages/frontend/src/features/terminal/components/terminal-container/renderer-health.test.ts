/**
 * The renderer health check must judge each renderer kind by its own shape.
 *
 * ## The defect these tests pin
 *
 * The check was `renderer._rowContainer !== undefined`. `_rowContainer` is a
 * `DomRenderer` field and nothing else has it, so:
 *
 *   * a healthy `WebglRenderer` failed the check and was replaced by a fresh
 *     `DomRenderer` on every tab — WebGL never ran, while the log said "renderer cannot
 *     draw";
 *   * the addon was dropped with it, so `onContextLoss` could never fire and the
 *     `FALLING_BACK` path was unreachable;
 *   * the measured CI evidence agrees: every terminal in every case carried the class
 *     `xterm-dom-renderer-owner-*` and `hasRowContainer: true`, on machines with a
 *     working GPU.
 *
 * The measured counter-example from the original defect (TASK 22) is kept as a case
 * here: a renderer with **no** row container, no selection container and no canvas is a
 * blank screen, and must still be replaced.
 */
import { describe, expect, it, vi } from 'vitest'

import {
  inspectRenderer,
  isTerminalDisposed,
  repairRendererIfNeeded,
  waitForRendererToSettle,
} from './renderer-health'

/** A terminal stub whose `_core` is the slice the health check reads. */
function terminalWith(renderer: unknown, { disposed = false } = {}) {
  const screen = document.createElement('div')
  const setRenderer = vi.fn()
  const createRenderer = vi.fn(() => ({
    _rowContainer: {},
    _selectionContainer: {},
  }))
  return {
    screen,
    setRenderer,
    createRenderer,
    terminal: {
      _core: {
        _store: { _isDisposed: disposed },
        screenElement: screen,
        _renderService: { _renderer: { value: renderer }, setRenderer },
        _createRenderer: createRenderer,
      },
    } as never,
  }
}

/**
 * A terminal whose installed renderer is a **healthy WebGL renderer**.
 *
 * ## Why this is a terminal builder, not a renderer builder
 *
 * `WebglRenderer` appends its canvas to the terminal's `screenElement`, so the canvas and
 * the screen are one fact: a renderer built against a different div describes a different
 * terminal. The first version built the renderer against a screen of its own and then
 * handed a terminal with another screen to the check — `canvasAttached: false`, correctly.
 *
 * Building both together is what makes the case describe what the product would see.
 */
function terminalWithHealthyWebgl({ disposed = false } = {}) {
  const stub = terminalWith(null, { disposed })
  const canvas = document.createElement('canvas')
  stub.screen.appendChild(canvas)
  const renderer = {
    constructor: { name: 'WebglRenderer' },
    _canvas: canvas,
    _gl: { isContextLost: () => false },
    _model: {},
    _renderLayers: [],
  }
  stub.terminal = {
    _core: {
      _store: { _isDisposed: disposed },
      screenElement: stub.screen,
      _renderService: {
        _renderer: { value: renderer },
        setRenderer: stub.setRenderer,
      },
      _createRenderer: stub.createRenderer,
    },
  } as never
  return { ...stub, renderer }
}

/** The shape `DomRenderer` has after `_createDomElement` — what the product must trust. */
const healthyDom = () => ({
  constructor: { name: 'DomRenderer' },
  _rowContainer: document.createElement('div'),
  _selectionContainer: document.createElement('div'),
})

describe('inspectRenderer judges each renderer kind by its own shape', () => {
  it('a healthy DOM renderer is drawable', () => {
    const { terminal } = terminalWith(healthyDom())
    expect(inspectRenderer(terminal)).toMatchObject({
      kind: 'dom',
      state: 'ready',
      drawable: true,
    })
  })

  it('a DOM renderer missing its containers is not drawable', () => {
    // The measured blank-screen shape: containers absent, so it paints nothing.
    const { terminal } = terminalWith({
      constructor: { name: 'Nn' },
      _rowContainer: undefined,
      _selectionContainer: undefined,
    })
    const health = inspectRenderer(terminal)
    expect(health.drawable).toBe(false)
    expect(health.state).toBe('unsupported')
  })

  it('a half-built DOM renderer is not drawable', () => {
    // One container but not the other is still a renderer that cannot draw reliably.
    const { terminal } = terminalWith({
      _rowContainer: document.createElement('div'),
      _selectionContainer: undefined,
    })
    expect(inspectRenderer(terminal).drawable).toBe(false)
  })

  it('a healthy WebGL renderer IS drawable — the regression this fixes', () => {
    /*
     * This is the assertion the old check failed. It is the whole point of the change:
     * under `_rowContainer !== undefined`, a working WebGL renderer was "broken" and got
     * replaced on every single tab.
     */
    const { terminal } = terminalWithHealthyWebgl()
    const health = inspectRenderer(terminal)
    expect(health).toMatchObject({
      kind: 'webgl',
      state: 'ready',
      drawable: true,
    })
    expect(health.detail).toContain('canvasAttached=true')
    expect(health.detail).toContain('contextAlive=true')
  })

  it('a WebGL renderer whose canvas left the tree is not drawable', () => {
    // `WebglRenderer`'s dispose removes the canvas; a renderer whose canvas is detached
    // is not painting, which is the same blank screen by another route.
    const built = terminalWithHealthyWebgl()
    built.screen.removeChild(
      (built.renderer as { _canvas: HTMLCanvasElement })._canvas,
    )
    const { terminal } = built
    expect(inspectRenderer(terminal)).toMatchObject({
      kind: 'webgl',
      state: 'invalid',
      drawable: false,
    })
  })

  it('a WebGL renderer with a lost context is not drawable', () => {
    const built = terminalWithHealthyWebgl()
    ;(built.renderer as { _gl: unknown })._gl = { isContextLost: () => true }
    const { terminal } = built
    expect(inspectRenderer(terminal)).toMatchObject({
      kind: 'webgl',
      state: 'context_lost',
      drawable: false,
    })
  })

  it('a canvas without a context is initializing, not ready', () => {
    const built = terminalWithHealthyWebgl()
    delete (built.renderer as { _gl?: unknown })._gl
    const health = inspectRenderer(built.terminal)
    expect(health).toMatchObject({
      kind: 'webgl',
      state: 'initializing',
      drawable: false,
    })
    expect(health.detail).toContain('contextPresent=false')
    expect(repairRendererIfNeeded(built.terminal).repaired).toBe(false)
    expect(
      repairRendererIfNeeded(built.terminal, { allowInitializing: true })
        .repaired,
    ).toBe(true)
  })

  it('a context that appears during the bounded wait becomes ready', async () => {
    const built = terminalWithHealthyWebgl()
    const renderer = built.renderer as { _gl?: unknown }
    delete renderer._gl
    setTimeout(() => {
      renderer._gl = { isContextLost: () => false }
    }, 20)

    await expect(
      waitForRendererToSettle(built.terminal, { timeoutMs: 500 }),
    ).resolves.toMatchObject({
      kind: 'webgl',
      state: 'ready',
      drawable: true,
    })
  })

  it('a renderer with no containers and no canvas cannot paint and is replaced', () => {
    /*
     * ## The measured blank renderer
     *
     * TASK 22 recorded a terminal with `hasRenderer: true` whose renderer had no row
     * container, no selection container and no element — a blank screen that every
     * "is a renderer installed?" check described as healthy.
     *
     * The first version of this module classified that shape as `unknown → drawable`,
     * reasoning that an unfamiliar renderer should not be dropped. That was wrong in
     * the one way that matters: this exact shape *is* the defect. Nothing here draws.
     */
    const { terminal, createRenderer } = terminalWith({
      constructor: { name: 'Nn' },
    })
    const health = inspectRenderer(terminal)
    expect(health).toMatchObject({
      kind: 'unknown',
      state: 'unsupported',
      drawable: false,
    })
    expect(repairRendererIfNeeded(terminal).repaired).toBe(true)
    expect(createRenderer).toHaveBeenCalledTimes(1)
  })

  it('a future renderer that has its own drawing surface is trusted', () => {
    /*
     * The other side of the rule: a renderer this module does not know by name, but
     * which does own a canvas, is judged on that canvas. The product must not drop a
     * renderer merely because it is new — that is the failure being fixed, one version
     * later.
     */
    const built = terminalWithHealthyWebgl()
    /*
     * Same terminal, a renderer with a field no current version has. The judgment is on
     * the drawing surface the renderer owns, not on a class name — so a future renderer
     * that keeps a canvas is trusted without this module having to recognise it.
     */
    ;(built.renderer as Record<string, unknown>).someFutureRenderer = true
    const health = inspectRenderer(built.terminal)
    expect(health.kind).toBe('webgl')
    expect(health.drawable).toBe(true)
    expect(repairRendererIfNeeded(built.terminal).repaired).toBe(false)
    expect(built.setRenderer).not.toHaveBeenCalled()
  })

  it('no renderer at all is reported as such', () => {
    const { terminal } = terminalWith(null)
    expect(inspectRenderer(terminal)).toMatchObject({
      kind: 'unknown',
      state: 'initializing',
      drawable: false,
    })
    expect(inspectRenderer(terminal).detail).toContain('no renderer')
  })

  it('a disposed terminal is not initializing', () => {
    const { terminal } = terminalWith(null, { disposed: true })
    expect(inspectRenderer(terminal)).toMatchObject({
      kind: 'unknown',
      state: 'disposed',
      drawable: false,
    })
  })
})

describe('repairRendererIfNeeded replaces only what cannot draw', () => {
  it('replaces the blank DOM renderer the defect produced', () => {
    const { terminal, setRenderer, createRenderer } = terminalWith({})
    const result = repairRendererIfNeeded(terminal)
    expect(result.repaired).toBe(true)
    expect(createRenderer).toHaveBeenCalledTimes(1)
    expect(setRenderer).toHaveBeenCalledTimes(1)
  })

  it('does not touch a healthy WebGL renderer', () => {
    // Mutation: restoring the `_rowContainer` test makes this fail — the healthy WebGL
    // renderer is "repaired" and the addon is effectively dropped on every tab.
    const { terminal, setRenderer } = terminalWithHealthyWebgl()
    expect(repairRendererIfNeeded(terminal).repaired).toBe(false)
    expect(setRenderer).not.toHaveBeenCalled()
  })

  it('never writes to a disposed terminal', () => {
    /*
     * The addon's own restore guard exists for the same reason: writing to a disposed
     * terminal is worse than leaving it blank. This is the boundary the hook relies on.
     */
    const { terminal, setRenderer, createRenderer } = terminalWith(
      {},
      { disposed: true },
    )
    expect(repairRendererIfNeeded(terminal).repaired).toBe(false)
    expect(setRenderer).not.toHaveBeenCalled()
    expect(createRenderer).not.toHaveBeenCalled()
    expect(isTerminalDisposed(terminal)).toBe(true)
  })

  it('reports rather than throws when the terminal cannot be repaired', () => {
    // A terminal object without `_createRenderer` must not crash the render path.
    const terminal = {
      _core: { _renderService: { _renderer: { value: {} } } },
    } as never
    expect(() => repairRendererIfNeeded(terminal)).not.toThrow()
    expect(repairRendererIfNeeded(terminal).repaired).toBe(false)
  })
})
