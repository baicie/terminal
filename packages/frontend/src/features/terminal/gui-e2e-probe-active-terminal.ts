/**
 * Which of the registered terminals the user is looking at.
 *
 * ## Why this is its own module
 *
 * It is the part of the GUI probe that was wrong four times, each time differently:
 *
 *   1. the global was assigned outright, so the newest mount won regardless of tab;
 *   2. only `invisible` counted as hidden, while the layout also uses `hidden` for a
 *      pane outside the current split;
 *   3. the installer was called with one argument, so `element` was `undefined` on
 *      every registry entry and the fallback loop skipped all of them, returning the
 *      newest terminal again;
 *   4. `offsetParent === null` looked like a better visibility test but is `null` for
 *      every element under jsdom, which made every terminal look hidden.
 *
 * Each of those produced the same symptom — a spec reading a terminal the user was not
 * looking at — and the same wrong conclusion — "the command never printed". Keeping the
 * rule in one small file with its own tests is what makes the next failure land here
 * rather than being re-diagnosed from scratch.
 */

/** The parts of a terminal this selection needs. */
export interface SelectableTerminal {
  element?: Element
}

/**
 * Whether a node is hidden by the layout.
 *
 * Deliberately **only** the two classes. `offsetParent === null` would be the browser's
 * own answer, but jsdom never lays anything out, so it is `null` for every element — the
 * same predicate would make every terminal look hidden under test and the probe would
 * answer nothing. The classes are what the layout actually sets, and they are observable
 * in both environments.
 */
export function isHiddenByLayout(node: Element): boolean {
  return node.closest('.invisible') !== null || node.closest('.hidden') !== null
}

/**
 * The terminal the user is looking at, given the registry and the live DOM.
 *
 * ## Two pairings, in order of confidence
 *
 * 1. **By position.** `.xterm` nodes appear in mount order, which is registry order, so
 *    when the counts agree position pairs them exactly. This is the path a normally
 *    running app takes.
 * 2. **By the terminal's own element.** When the counts disagree (a tab mid-unmount,
 *    say), an entry that carries `element` can still be checked directly.
 *
 * The last resort returns the newest entry, because returning nothing would make every
 * caller handle a null it cannot act on. That is a deliberate weaker answer, and it is
 * why the two pairings above are tried first.
 */
export function selectActiveTerminal<T extends SelectableTerminal>(
  registry: readonly T[],
  fallback: T,
): T {
  if (registry.length === 0) return fallback
  const nodes = Array.from(document.querySelectorAll('.xterm'))
  if (nodes.length === registry.length) {
    for (let index = registry.length - 1; index >= 0; index -= 1) {
      if (!isHiddenByLayout(nodes[index])) return registry[index]
    }
  }
  for (let index = registry.length - 1; index >= 0; index -= 1) {
    const candidate = registry[index]
    const node = candidate.element
    if (!node || typeof node.closest !== 'function') continue
    if (!isHiddenByLayout(node)) return candidate
  }
  return registry[registry.length - 1]
}

/**
 * xterm's own view of whether a terminal has a renderer.
 *
 * ## Why the DOM alone cannot answer it
 *
 * A blank terminal with no `.xterm-rows` has two very different causes: the renderer was
 * never created, or it was created and its DOM was later removed. `hasRenderer()` is
 * `!!this._renderService._renderer.value` — it distinguishes them, and it is the only
 * thing that does.
 *
 * Read defensively. These are private fields; a rename in a future xterm turns this into
 * `{ supported: false }` rather than throwing inside a diagnostic.
 */
export interface RendererObservation {
  supported: boolean
  hasRenderer?: boolean | null
  rendererType?: string | null
  /*
   * ## What kind of renderer it is, and why the observation has to say
   *
   * `hasRenderer` is true for a `WebglRenderer` and for a `DomRenderer` alike, and the
   * kind is the whole question: the product used to drop every healthy WebGL renderer
   * because its health check looked for a DOM-only field. A probe that reported only
   * `hasRenderer: true` described both the broken and the fixed build identically, so no
   * case could tell "WebGL is working" from "WebGL was silently replaced".
   *
   * These fields are read from the same `_core` slice the product's own check reads
   * (`renderer-health.ts`), so the probe and the product agree on what they are looking
   * at rather than each guessing.
   */
  canvasAttached?: boolean | null
  contextPresent?: boolean | null
  contextAlive?: boolean | null
  rowContainer?: boolean | null
  selectionContainer?: boolean | null
  state?:
    | 'initializing'
    | 'ready'
    | 'context_lost'
    | 'invalid'
    | 'unsupported'
    | 'disposed'
  reason?: string
}

export function observeRenderer(terminal: object): RendererObservation {
  const current = terminal as {
    _core?: {
      screenElement?: Element | null
      _renderService?: {
        hasRenderer?: () => boolean
        _renderer?: { value?: unknown }
      }
    }
    _renderService?: {
      hasRenderer?: () => boolean
      _renderer?: { value?: unknown }
    }
  }
  try {
    /*
     * `_core` first, the top-level field second. The product's check reads `_core`
     * (that is where `_renderService` actually lives in this xterm build); the
     * top-level shape is what the older probe read, so both are tried and the
     * observation records which answered.
     */
    const service = current._core?._renderService ?? current._renderService
    if (service === undefined || service === null) {
      return { supported: false, reason: 'no _renderService on the terminal' }
    }
    const renderer = (service._renderer?.value ?? null) as Record<
      string,
      unknown
    > | null
    const shape = renderer ?? {}
    const canvas = shape._canvas
    const gl = shape._gl as WebGL2RenderingContext | undefined
    const screen = current._core?.screenElement ?? null
    const canvasAttached =
      canvas instanceof HTMLCanvasElement &&
      screen !== null &&
      screen.contains(canvas)
    const contextPresent = gl !== undefined && gl !== null
    const rowContainer = shape._rowContainer !== undefined
    const selectionContainer = shape._selectionContainer !== undefined
    const contextAlive =
      contextPresent && typeof gl?.isContextLost === 'function'
        ? gl.isContextLost() === false
        : null
    let state: NonNullable<RendererObservation['state']>
    if (renderer === null) state = 'initializing'
    else if (rowContainer || selectionContainer) {
      state = rowContainer && selectionContainer ? 'ready' : 'invalid'
    } else if (canvas instanceof HTMLCanvasElement || contextPresent) {
      state = !canvasAttached
        ? 'invalid'
        : !contextPresent
          ? 'initializing'
          : !contextAlive
            ? 'context_lost'
            : 'ready'
    } else {
      state = 'unsupported'
    }
    return {
      supported: true,
      hasRenderer:
        typeof service.hasRenderer === 'function'
          ? service.hasRenderer()
          : null,
      rendererType:
        (renderer?.constructor as { name?: string } | undefined)?.name ?? null,
      rowContainer,
      selectionContainer,
      canvasAttached,
      contextPresent,
      contextAlive,
      state,
    }
  } catch (error) {
    return { supported: false, reason: String(error) }
  }
}
