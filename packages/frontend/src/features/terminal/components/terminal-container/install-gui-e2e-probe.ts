/**
 * Conditionally attach the read-only GUI E2E probe.
 *
 * Split out for the source-size gate, and for one behaviour that is easy to get
 * wrong: the guard has to be a **build-time constant at the call site**. The first
 * version imported the probe statically and checked the flag *inside* the install
 * function, so the marker string survived into `dist/js/container.*.js` even
 * though nothing called it. A dynamic import behind a literal comparison is what
 * lets the bundler drop both the call and the module.
 *
 * `isDisposed` is read after the import resolves: unmounting during that gap must
 * not attach a probe to a disposed terminal.
 */
import type { Terminal } from '@baicie/xterm'

export function installGuiE2EProbeIfBuilt(
  terminal: Terminal,
  isDisposed: () => boolean,
): () => void {
  if (import.meta.env.VITE_TERMINAL_GUI_E2E !== '1') return () => undefined
  let dispose: () => void = () => undefined
  /*
   * The rejection is recorded, not swallowed.
   *
   * This promise had no `catch`, so a chunk that failed to load left the probe absent
   * with no trace anywhere: every case that needed it reported "the probe is absent —
   * the frontend was built without VITE_TERMINAL_GUI_E2E=1", which is a guess about the
   * build flag rather than a statement about the import.
   */
  void import('@/features/terminal/gui-e2e-probe')
    .then(({ installGuiE2EProbe }) => {
      if (!isDisposed()) dispose = installGuiE2EProbe(terminal)
    })
    .catch(error => {
      ;(window as unknown as { __probeImportError?: string }).__probeImportError = String(error)
    })
  return () => dispose()
}
