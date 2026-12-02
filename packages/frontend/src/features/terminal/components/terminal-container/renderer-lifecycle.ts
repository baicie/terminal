/**
 * The renderer's life as an explicit state machine.
 *
 * ## Why a state machine and not a few booleans
 *
 * The hook had four independent refs (`addonRef`, `suspendedRef`, `recoveryAttemptsRef`,
 * `termRef`) whose combinations were supposed to be impossible but were not modelled. Two
 * measured failure shapes came from combinations nobody had enumerated:
 *
 *   * a **disposed** terminal asked to recover — the addon's own restore guard exists for
 *     exactly this, so the product must not route around it;
 *   * a **previous** terminal's context-loss callback disposing the **current** addon,
 *     because the callback only compared the addon instance and the hook had already
 *     replaced it.
 *
 * The states below make both unrepresentable: recovery is only reachable from a state a
 * live terminal can be in, and every transition is applied to an explicit generation.
 *
 * ## The transitions the task book names
 *
 *   DOM_READY → WEBGL_INITIALIZING → WEBGL_READY
 *   WEBGL_INITIALIZING → WEBGL_FAILED → FALLING_BACK → DOM_READY
 *   WEBGL_READY → (context loss) → FALLING_BACK → DOM_READY
 *   any → DISPOSED
 *
 * `FALLING_BACK` is kept distinct from `DOM_READY` because they mean different things to a
 * reader: one says a replacement is in progress, the other says nothing is being attempted.
 * Collapsing them is how "WebGL failed" became indistinguishable from "WebGL was never
 * tried".
 */

/** Every state the renderer can be in. */
export type RendererState =
  | 'DOM_READY'
  | 'WEBGL_INITIALIZING'
  | 'WEBGL_READY'
  | 'WEBGL_FAILED'
  | 'FALLING_BACK'
  | 'DISPOSED'

/** One transition the machine actually took. */
export interface RendererTransition {
  from: RendererState | null
  to: RendererState
  reason: string
}

/** What a caller asks for, and what it gets back. */
export interface TransitionResult {
  ok: boolean
  state: RendererState
  /** Set when the caller's generation no longer owns the machine. */
  stale?: true
  /** Set when the machine refused a transition it does not allow. */
  refused?: RendererState
}

export const RENDERER_STATES: readonly RendererState[] = Object.freeze([
  'DOM_READY',
  'WEBGL_INITIALIZING',
  'WEBGL_READY',
  'WEBGL_FAILED',
  'FALLING_BACK',
  'DISPOSED',
] as const)

/** Transitions allowed from each state. Anything else is a defect, not a no-op. */
const ALLOWED: Readonly<Record<RendererState, readonly RendererState[]>> = Object.freeze({
  DOM_READY: ['WEBGL_INITIALIZING', 'DISPOSED'],
  WEBGL_INITIALIZING: ['WEBGL_READY', 'WEBGL_FAILED', 'DOM_READY', 'DISPOSED'],
  WEBGL_READY: ['FALLING_BACK', 'DISPOSED'],
  WEBGL_FAILED: ['FALLING_BACK', 'DOM_READY', 'DISPOSED'],
  FALLING_BACK: ['DOM_READY', 'WEBGL_INITIALIZING', 'DISPOSED'],
  DISPOSED: [],
})

export interface RendererLifecycleOptions {
  generation?: number
  onChange?: (transition: RendererTransition) => void
}

/**
 * A renderer lifecycle bound to one terminal generation.
 *
 * `generation` is bumped by whoever owns the terminal instance. A transition carrying a
 * stale generation is **ignored**, which is the mechanism that stops a previous terminal's
 * callback from acting on the current one.
 */
export function createRendererLifecycle({
  generation = 0,
  onChange = () => {},
}: RendererLifecycleOptions = {}) {
  let state: RendererState = 'DOM_READY'
  let currentGeneration = generation
  const history: RendererTransition[] = []

  const record = (from: RendererState | null, to: RendererState, reason: string): void => {
    const transition: RendererTransition = { from, to, reason }
    history.push(transition)
    onChange(transition)
  }

  return {
    /** The current state. */
    get state(): RendererState {
      return state
    },
    get generation(): number {
      return currentGeneration
    },
    /** The transitions actually taken, for the evidence record. */
    get history(): RendererTransition[] {
      return history.slice()
    },

    /** Begin a new terminal. Any in-flight state belongs to the previous one. */
    rebind(nextGeneration: number): void {
      currentGeneration = nextGeneration
      state = 'DOM_READY'
      record(null, 'DOM_READY', `generation ${nextGeneration}`)
    },

    /**
     * Apply a transition, but only if it belongs to the current generation.
     *
     * Returns `{ ok: false, stale: true }` for a stale caller. The distinction from a
     * refused transition matters: a stale callback is *expected* after a rebind, a refused
     * one means the code asked for something impossible.
     */
    transition(
      next: RendererState,
      {
        generation: from = currentGeneration,
        reason = '',
      }: { generation?: number; reason?: string } = {},
    ): TransitionResult {
      if (from !== currentGeneration) return { ok: false, stale: true, state }
      if (!ALLOWED[state].includes(next)) {
        /*
         * A transition the machine does not allow is refused rather than performed. The
         * alternative — performing it anyway — is how `DISPOSED → WEBGL_INITIALIZING` (a
         * disposed terminal recreating a renderer) becomes possible again.
         */
        return { ok: false, state, refused: next }
      }
      const previous = state
      state = next
      record(previous, next, reason)
      return { ok: true, state }
    },

    /** Whether a fresh WebGL attempt is allowed. */
    canAttemptWebgl(): boolean {
      return state === 'DOM_READY' || state === 'FALLING_BACK'
    },

    /** Whether the terminal is gone, after which nothing may be created. */
    get isDisposed(): boolean {
      return state === 'DISPOSED'
    },
  }
}

export type RendererLifecycle = ReturnType<typeof createRendererLifecycle>
