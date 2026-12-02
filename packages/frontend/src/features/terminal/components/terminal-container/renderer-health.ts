/**
 * What a renderer has to look like to be trusted, and how to replace one that is not.
 *
 * ## The defect this replaces
 *
 * The health check was `renderer._rowContainer !== undefined`. That field exists on
 * `DomRenderer` and on nothing else — verified against the installed packages:
 *
 *   `@baicie/xterm@0.1.7`: `DomRenderer` is the only class in the bundle containing
 *   `_rowContainer` (32 occurrences, all inside it). `@xterm/addon-webgl@0.19.0`:
 *   `WebglRenderer` never declares it; its members are `_gl`, `_canvas`, `_model`,
 *   `_renderLayers`, and it **throws in its constructor** when `getContext('webgl2')`
 *   returns null.
 *
 * So the check was not "can this renderer draw" — it was "is this the DOM renderer". A
 * healthy `WebglRenderer` failed it and was replaced by a fresh `DomRenderer` on every tab:
 * the product ran with WebGL disabled everywhere while the log said `renderer cannot draw`,
 * and the addon was dropped with it so `onContextLoss` could never fire.
 *
 * The measured CI evidence agrees: every terminal in every case carried
 * `xterm-dom-renderer-owner-*` and `hasRowContainer: true`, on machines with a working GPU.
 *
 * ## How it decides now
 *
 * By renderer kind, on the shape each kind actually has:
 *
 *   DOM    `_rowContainer` and `_selectionContainer` — the containers its
 *          `_createDomElement` fills in, and the reason a blank DOM renderer is
 *          detectable at all;
 *   WebGL  a canvas **attached to the terminal's screen element** and a live `_gl`.
 *          Constructor-time failure throws, so reaching the check with no context means
 *          the context was lost after install;
 *   neither  a shell that cannot paint. See the note on `unknown` below.
 */
import type { Terminal as XTerminal } from '@baicie/xterm'

/** The renderer kinds this module can judge. */
export type RendererKind = 'dom' | 'webgl' | 'unknown'

/** What was observed about the installed renderer. */
export interface RendererHealth {
  kind: RendererKind
  /** Whether the renderer has the shape its kind requires. */
  drawable: boolean
  /** Human-readable reason, for the log line and for the E2E probe. */
  detail: string
}

/**
 * The `_core` slice this module touches.
 *
 * Every private access goes through this one interface, so a future xterm with a different
 * internal shape is a single place to fix.
 */
interface TerminalCore {
  _store?: { _isDisposed?: boolean }
  _renderService?: {
    _renderer?: { value?: unknown }
    setRenderer?: (renderer: unknown) => void
  }
  _createRenderer?: () => unknown
  screenElement?: Element | null
}

function coreOf(terminal: XTerminal | null): TerminalCore | null {
  if (terminal === null || terminal === undefined) return null
  const core = (terminal as unknown as { _core?: TerminalCore })._core
  return core ?? null
}

/** The renderer currently installed on the terminal, if any. */
export function installedRenderer(terminal: XTerminal | null): unknown {
  return coreOf(terminal)?._renderService?._renderer?.value ?? null
}

/**
 * Classify the installed renderer and decide whether it can draw.
 *
 * Reads only: no terminal is mutated here, which is what lets tests call it against
 * literal objects and the product call it against the real classes.
 */
export function inspectRenderer(terminal: XTerminal | null): RendererHealth {
  const core = coreOf(terminal)
  if (core === null) {
    return { kind: 'unknown', drawable: false, detail: 'the terminal has no _core' }
  }
  const renderer = core._renderService?._renderer?.value ?? null
  if (renderer === null) {
    return { kind: 'unknown', drawable: false, detail: 'no renderer is installed' }
  }

  const shape = renderer as Record<string, unknown>

  /*
   * DOM: the two containers `DomRenderer` builds in `_createDomElement`. Requiring both is
   * what makes a *half*-built DOM renderer detectable — the measured blank-screen shape
   * from TASK 22 had neither.
   */
  if (shape._rowContainer !== undefined || shape._selectionContainer !== undefined) {
    const hasRows = shape._rowContainer !== undefined
    const hasSelection = shape._selectionContainer !== undefined
    return {
      kind: 'dom',
      drawable: hasRows && hasSelection,
      detail: `dom renderer (rowContainer=${hasRows}, selectionContainer=${hasSelection})`,
    }
  }

  /*
   * WebGL: a canvas the renderer attached to the terminal's screen element, plus a live
   * context. `WebglRenderer` appends the canvas in its constructor and removes it on
   * dispose, so a canvas that is not in the tree means the renderer is not driving
   * anything — the same blank outcome by a different route.
   *
   * `isContextLost()` is a public WebGL API: a lost context is exactly the state that
   * precedes `onContextLoss`, and treating it as healthy would keep a renderer that cannot
   * paint.
   *
   * ## Why the kind is decided by the canvas, not by "not DOM"
   *
   * An earlier shape of this function fell through to `unknown → drawable` for anything
   * without DOM containers, and an **empty object** landed there — precisely the measured
   * blank renderer, recognised as healthy by a rule meant to protect unfamiliar renderers.
   * WebGL is therefore identified positively, by the canvas the real `WebglRenderer` always
   * creates.
   */
  const canvas = shape._canvas
  const gl = shape._gl
  if (canvas instanceof HTMLCanvasElement || gl !== undefined) {
    const attached =
      canvas instanceof HTMLCanvasElement &&
      core.screenElement !== undefined &&
      core.screenElement !== null &&
      canvas.parentElement !== null &&
      core.screenElement.contains(canvas)
    const contextAlive =
      gl === undefined ||
      (typeof (gl as WebGL2RenderingContext).isContextLost === 'function' &&
        (gl as WebGL2RenderingContext).isContextLost() === false)
    return {
      kind: 'webgl',
      drawable: attached && contextAlive,
      detail: `webgl renderer (canvasAttached=${attached}, contextAlive=${contextAlive})`,
    }
  }

  /*
   * Neither DOM containers nor a canvas.
   *
   * A renderer with no containers and no canvas cannot paint — there is nothing in it that
   * draws. This is the measured blank renderer (TASK 22), and letting it through as
   * "unfamiliar" reintroduces the defect in a new form.
   *
   * A genuinely new xterm renderer would keep some drawing surface (a canvas, an SVG root,
   * an offscreen surface reference). If one appears, extend this function by identifying it
   * positively, by what it *has*, rather than by assuming anything unrecognised is fine.
   */
  return {
    kind: 'unknown',
    drawable: false,
    detail: `renderer has neither DOM containers nor a canvas (${Object.keys(shape).slice(0, 6).join(', ')})`,
  }
}

/**
 * Install a fresh `DomRenderer` if — and only if — the installed one cannot draw.
 *
 * Returns whether anything was replaced, so a caller can log or count it instead of
 * reporting an unconditional fallback as if it were normal.
 */
export function repairRendererIfNeeded(terminal: XTerminal | null): {
  repaired: boolean
  health: RendererHealth
} {
  const core = coreOf(terminal)
  const health = inspectRenderer(terminal)
  if (core === null) return { repaired: false, health }
  if (core._store?._isDisposed === true) return { repaired: false, health }
  if (health.drawable) return { repaired: false, health }

  const service = core._renderService
  if (typeof service?.setRenderer !== 'function' || typeof core._createRenderer !== 'function') {
    return { repaired: false, health }
  }
  service.setRenderer(core._createRenderer())
  return { repaired: true, health }
}

/** Whether the terminal itself has been disposed; renderer work must stop there. */
export function isTerminalDisposed(terminal: XTerminal | null): boolean {
  return coreOf(terminal)?._store?._isDisposed === true
}
