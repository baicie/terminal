import { WebglAddon } from '@xterm/addon-webgl'
import type { Terminal as XTerminal } from '@baicie/xterm'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  inspectRenderer,
  isTerminalDisposed,
  repairRendererIfNeeded,
  waitForRendererToSettle,
  type RendererHealth,
} from './renderer-health'
import { createRendererLifecycle } from './renderer-lifecycle'

const MAX_WEBGL_RECOVERY_ATTEMPTS = 3

interface UseTerminalWebglOptions {
  term: XTerminal | null
  active: boolean
  ready: boolean
  refresh: () => void
}

/**
 * Own one terminal's WebGL addon for exactly as long as that terminal exists.
 *
 * ## Ownership
 *
 * Every mutable ref in this hook is either keyed to the addon instance it belongs to or
 * cleared when the terminal it describes goes away. That is not tidiness: `WebglAddon`
 * holds `this._terminal` from `activate()` and, on dispose, restores the DOM renderer
 * through `this._terminal._core._renderService`. An addon disposed after its terminal was
 * replaced therefore repairs the *wrong* terminal — measured as a blank new tab whose
 * renderer was swapped by the previous tab's teardown.
 *
 * Three facts are kept together, and a cleanup only acts when all three still match:
 *
 *   `addonRef`     the addon instance this effect created;
 *   `generationRef` the effect generation that created it;
 *   `termRef`      the terminal the addon was installed on.
 *
 * ## Why the health check is not `_rowContainer`
 *
 * `_rowContainer` is a `DomRenderer` field. `WebglRenderer` does not have one, so the
 * previous check replaced **every healthy WebGL renderer** with a DOM one on every tab —
 * see `renderer-health.ts` for the measurement. The check now asks each renderer kind
 * the question that applies to it, and an unrecognised renderer is left alone.
 */
export function useTerminalWebgl({
  term,
  active,
  ready,
  refresh,
}: UseTerminalWebglOptions) {
  const addonRef = useRef<WebglAddon | null>(null)
  const suspendedRef = useRef(false)
  const recoveryAttemptsRef = useRef(0)
  const activeRef = useRef(active)
  const termRef = useRef<XTerminal | null>(null)
  const generationRef = useRef(0)
  /** The generation the currently-installed addon belongs to. */
  const addonGenerationRef = useRef<number | null>(null)
  /*
   * The explicit state machine, kept across renders.
   *
   * The refs above say *what* is installed; the machine says *where in the lifecycle it
   * is*, and it refuses the transitions that produced the measured defects: recovering a
   * disposed terminal, and a previous terminal's callback acting on the current one. Its
   * history is what makes "WebGL failed and we fell back" distinguishable from "WebGL was
   * never attempted" in a log or an evidence record.
   */
  const lifecycleRef = useRef(createRendererLifecycle())
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh
  termRef.current = term
  const [recoveryVersion, setRecoveryVersion] = useState(0)
  activeRef.current = active

  /**
   * Drop the addon and make sure a working renderer is left behind.
   *
   * ## Why the addon's own dispose is not trusted
   *
   * `WebglAddon`'s restore is guarded by `if (this._terminal._core._store._isDisposed)
   * return`, and the addon can end up half-installed: the renderer is swapped in, the
   * canvas never produces a frame, and `onContextLoss` never fires. A disposed terminal
   * is therefore left to its own teardown, and a surviving renderer is inspected rather
   * than assumed to be correct.
   */
  const dispose = useCallback((terminal = termRef.current) => {
    const current = addonRef.current
    addonRef.current = null
    addonGenerationRef.current = null
    current?.dispose()
    if (isTerminalDisposed(terminal)) return
    const { repaired, health } = repairRendererIfNeeded(terminal, {
      allowInitializing: true,
    })
    if (repaired) {
      console.warn(
        `[xterm] renderer could not draw (${health.detail}); restoring the DOM renderer`,
      )
    }
    refreshRef.current()
  }, [])

  const requestRecovery = useCallback(() => {
    if (
      !activeRef.current ||
      !suspendedRef.current ||
      document.visibilityState === 'hidden' ||
      recoveryAttemptsRef.current >= MAX_WEBGL_RECOVERY_ATTEMPTS
    ) {
      return
    }
    recoveryAttemptsRef.current++
    suspendedRef.current = false
    setRecoveryVersion(version => version + 1)
  }, [])

  useEffect(() => {
    /*
     * A new terminal invalidates whatever the previous one installed.
     *
     * `term` is the dependency, so this runs on every terminal change. The generation is
     * bumped before anything else so an in-flight context-loss callback from the old
     * addon can tell it is stale.
     */
    generationRef.current += 1
    const generation = generationRef.current
    let cancelled = false
    /*
     * A new terminal starts the machine over: whatever the previous generation left behind
     * (an installed addon, a pending fallback) belongs to a terminal this effect is not
     * about. `rebind` puts the machine at `DOM_READY` for the new generation, and any
     * callback still holding the old generation is ignored rather than applied.
     */
    lifecycleRef.current.rebind(generation)

    if (!term || !active) {
      dispose(term)
      if (!active) {
        suspendedRef.current = false
        recoveryAttemptsRef.current = 0
      }
      return
    }
    if (addonRef.current || suspendedRef.current) return
    if (!lifecycleRef.current.canAttemptWebgl()) return

    try {
      const addon = new WebglAddon()
      lifecycleRef.current.transition('WEBGL_INITIALIZING', {
        generation,
        reason: 'WebglAddon installed',
      })
      addonRef.current = addon
      addonGenerationRef.current = generation
      addon.onContextLoss(() => {
        /*
         * Two guards, both measured as necessary:
         *
         *  • the addon must still be the installed one — a dispose followed by a
         *    recovery leaves the old addon's handler registered;
         *  • the generation must still match — a callback from the previous terminal
         *    must not dispose the new terminal's addon.
         *
         * The machine applies the same rule again: a transition carrying a stale
         * generation is ignored, so even a guard that drifted cannot act on the wrong
         * terminal.
         */
        if (addonRef.current !== addon) return
        if (addonGenerationRef.current !== generation) return
        console.warn('[xterm] WebGL context lost; using default renderer')
        lifecycleRef.current.transition('FALLING_BACK', {
          generation,
          reason: 'context lost',
        })
        dispose()
        lifecycleRef.current.transition('DOM_READY', {
          generation,
          reason: 'DOM renderer restored',
        })
        suspendedRef.current = true
        refresh()
      })
      term.loadAddon(addon)
      /*
       * ## Verify the addon can actually draw, immediately
       *
       * `loadAddon` does not throw when the GPU context is unusable — the addon swaps its
       * renderer in via `setRenderer(...)` and then quietly produces nothing. Running the
       * kind-aware check here — once, right after the swap — turns "the terminal is
       * mysteriously empty" into "the addon was dropped and a DomRenderer took its
       * place", and leaves a healthy WebGL renderer alone.
       */
      const settle = (health: RendererHealth) => {
        if (cancelled || isTerminalDisposed(term)) return
        if (
          addonRef.current !== addon ||
          addonGenerationRef.current !== generation
        )
          return

        if (health.state === 'ready' && health.kind === 'webgl') {
          lifecycleRef.current.transition('WEBGL_READY', {
            generation,
            reason: health.detail,
          })
          console.info(
            `[xterm] renderer ready: ${health.kind} — ${health.detail}`,
          )
          return
        }

        /*
         * A renderer that reached a working DOM surface is a successful fallback, not
         * WebGL success. The two are different facts, and the previous `repaired === false`
         * branch reported both as `WEBGL_READY`.
         */
        if (health.state === 'ready' && health.kind === 'dom') {
          lifecycleRef.current.transition('DOM_READY', {
            generation,
            reason: 'the addon left the DOM renderer installed',
          })
          console.info(
            `[xterm] renderer ready: ${health.kind} — ${health.detail}`,
          )
          return
        }

        /*
         * `initializing` has already had its bounded wait by the time this runs. If it is
         * still not ready, force the fallback: leaving it installed is the blank-terminal
         * failure this whole module exists to prevent.
         */
        const forced = health.state === 'initializing'
        const { repaired, health: after } = repairRendererIfNeeded(term, {
          allowInitializing: forced,
        })
        if (repaired) {
          console.warn(
            `[xterm] WebGL renderer cannot draw (${after.detail}); using the DOM renderer`,
          )
          lifecycleRef.current.transition('WEBGL_FAILED', {
            generation,
            reason: after.detail,
          })
          lifecycleRef.current.transition('FALLING_BACK', {
            generation,
            reason: 'addon dropped',
          })
          lifecycleRef.current.transition('DOM_READY', {
            generation,
            reason: 'DOM renderer installed',
          })
        }
      }
      if (!isTerminalDisposed(term)) {
        const first = inspectRenderer(term)
        if (first.state === 'initializing' && first.kind === 'webgl') {
          void waitForRendererToSettle(term).then(settle)
        } else {
          settle(first)
        }
      }
      const lifecycle = lifecycleRef.current
      return () => {
        cancelled = true
        if (
          addonRef.current === addon &&
          addonGenerationRef.current === generation
        ) {
          /*
           * The terminal is going away: record it before anything else, so no later
           * callback can start a renderer for a terminal that cannot paint. `DISPOSED` has
           * no outgoing transitions, which is what makes that structural rather than a
           * convention every future caller has to remember.
           *
           * `lifecycle` is captured here rather than read from the ref inside the cleanup:
           * the ref's `.current` belongs to whichever render is newest, while this cleanup
           * belongs to this effect. The machine itself refuses a stale generation, so a
           * rebound machine is unaffected either way — the capture just makes that
           * obvious.
           */
          lifecycle.transition('DISPOSED', {
            generation,
            reason: 'effect cleanup',
          })
          dispose(term)
        }
      }
    } catch (error) {
      /*
       * `WebglAddon`'s constructor throws when the WebGL2 context cannot be created
       * (`throw new Error("WebGL2 not supported")`), and `loadAddon` can throw for other
       * reasons. Either way the addon never installed, so the machine goes back through
       * FALLING_BACK to the DOM renderer it already had.
       */
      lifecycleRef.current.transition('WEBGL_FAILED', {
        generation,
        reason: String(error),
      })
      lifecycleRef.current.transition('FALLING_BACK', {
        generation,
        reason: 'addon construction failed',
      })
      lifecycleRef.current.transition('DOM_READY', {
        generation,
        reason: 'DOM renderer retained',
      })
      dispose(term)
      suspendedRef.current = true
      console.warn(
        '[xterm] WebGL addon unavailable, using default renderer:',
        error,
      )
    }
  }, [active, dispose, recoveryVersion, refresh, term])

  useEffect(() => {
    if (!ready) return
    window.addEventListener('focus', requestRecovery)
    document.addEventListener('visibilitychange', requestRecovery)
    return () => {
      window.removeEventListener('focus', requestRecovery)
      document.removeEventListener('visibilitychange', requestRecovery)
    }
  }, [ready, requestRecovery])
}
