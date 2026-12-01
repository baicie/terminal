import { WebglAddon } from '@xterm/addon-webgl'
import type { Terminal as XTerminal } from '@baicie/xterm'
import { useCallback, useEffect, useRef, useState } from 'react'

const MAX_WEBGL_RECOVERY_ATTEMPTS = 3

interface UseTerminalWebglOptions {
  term: XTerminal | null
  active: boolean
  ready: boolean
  refresh: () => void
}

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
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh
  termRef.current = term
  const [recoveryVersion, setRecoveryVersion] = useState(0)
  activeRef.current = active

  /**
   * Drop the WebGL addon and make sure a **working** renderer is left behind.
   *
   * ## Why the addon's own dispose is not trusted
   *
   * `WebglAddon` replaces the DOM renderer through `setRenderer(this._renderer)` and
   * restores it on dispose — but its restore is guarded by
   * `if (terminal._core._store._isDisposed) return`, and the addon can end up half
   * installed: the renderer is swapped in, the canvas never produces a frame, and
   * `onContextLoss` never fires. Measured on a real WebView: the terminal reported
   * `hasRenderer: true` while its renderer had no row container, no selection container
   * and no element — a blank screen that `hasRenderer()` happily describes as healthy.
   *
   * So after disposing, the renderer is checked for the shape a DomRenderer must have.
   * If it is missing, one is created. This is a no-op on the normal path.
   */
  /**
   * Put a DomRenderer back when the installed renderer cannot draw.
   *
   * Both the post-install check and `dispose` need this, and both need it to be a no-op
   * on the healthy path.
   */
  const ensureDrawableRenderer = useCallback(() => {
    const core = (termRef.current as unknown as {
      _core?: {
        _store?: { _isDisposed?: boolean }
        _renderService?: {
          _renderer?: { value?: { _rowContainer?: unknown } | null }
          setRenderer?: (renderer: unknown) => void
        }
        _createRenderer?: () => unknown
      }
    })?._core
    if (core === undefined || core === null) return
    if (core._store?._isDisposed === true) return
    const service = core._renderService
    const renderer = service?._renderer?.value ?? null
    if (renderer !== null && (renderer as { _rowContainer?: unknown })._rowContainer !== undefined) {
      return
    }
    if (typeof service?.setRenderer === 'function' && typeof core._createRenderer === 'function') {
      console.warn('[xterm] renderer cannot draw; restoring the DOM renderer')
      service.setRenderer(core._createRenderer())
      refreshRef.current()
    }
  }, [])

  const dispose = useCallback(() => {
    const current = addonRef.current
    addonRef.current = null
    current?.dispose()
    ensureDrawableRenderer()
  }, [ensureDrawableRenderer])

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
    if (!term || !active) {
      dispose()
      if (!active) {
        suspendedRef.current = false
        recoveryAttemptsRef.current = 0
      }
      return
    }
    if (addonRef.current || suspendedRef.current) return

    try {
      const addon = new WebglAddon()
      addonRef.current = addon
      addon.onContextLoss(() => {
        if (addonRef.current !== addon) return
        console.warn('[xterm] WebGL context lost; using default renderer')
        dispose()
        suspendedRef.current = true
        refresh()
      })
      term.loadAddon(addon)
      /*
       * ## Verify the addon can actually draw, immediately
       *
       * `loadAddon` does not throw when the GPU context is unusable — the addon swaps its
       * renderer in via `setRenderer(...)` and then quietly produces nothing. Measured on
       * a real WebView: the visible terminal reported `hasRenderer: true` while its
       * renderer had no row container, no selection container and no element, so the
       * screen stayed blank with no error anywhere.
       *
       * The shape check is the same one `dispose` uses. Running it here — once, right
       * after the swap — turns "the terminal is mysteriously empty" into "the addon was
       * dropped and a DomRenderer took its place".
       */
      ensureDrawableRenderer()
      return () => {
        if (addonRef.current === addon) dispose()
      }
    } catch (error) {
      dispose()
      suspendedRef.current = true
      console.warn(
        '[xterm] WebGL addon unavailable, using default renderer:',
        error,
      )
    }
  }, [active, dispose, ensureDrawableRenderer, recoveryVersion, refresh, term])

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
