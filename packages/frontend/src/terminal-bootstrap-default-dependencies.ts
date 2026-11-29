import type { BootstrapDependencies } from './terminal-bootstrap'
import { loadInputProbeAutomationConfig } from './experiments/terminal-input-probe/probe-automation'
import { loadRawInputProbeConfig } from './experiments/terminal-raw-input-probe/protocol'
import { loadShellProbeConfig } from './experiments/terminal-shell-probe/protocol'
import { loadTerminalSmokeConfig } from './features/terminal/smoke/terminal-smoke-contract'
import { loadRemotePromptProbeConfig } from './features/terminal/services/remote-prompt-probe'

/**
 * ## The probe configs are only read in a smoke build
 *
 * Measured: a production binary starts, renders `main.tsx evaluated`, and then stops —
 * no database is ever created. The cause was here. These five loaders were **static
 * imports** called on every startup regardless of `VITE_TERMINAL_SMOKE_BUILD`, and each
 * one invokes a Rust command (`terminal_smoke_config`, `input_probe_config`, …). Those
 * commands are now behind the `smoke-probe` cargo feature, so in a production build they
 * do not exist — the invoke rejects and the bootstrap gate never completes.
 *
 * `loadSmokeRoot` and the other roots already refused to load outside a smoke build; the
 * configs did not. Guarding them the same way is what makes "the test surface is absent
 * from production" true on **both** sides rather than only in Rust: a command the binary
 * does not have must not be called by the bundle either.
 *
 * The guard is a build-time constant compared literally, so a production bundle drops
 * the call and the loader together.
 */
const NOT_A_SMOKE_BUILD = () =>
  import.meta.env.VITE_TERMINAL_SMOKE_BUILD !== '1'

export const defaultBootstrapDependencies: BootstrapDependencies = {
  loadConfig: () => (NOT_A_SMOKE_BUILD() ? Promise.resolve(null) : loadTerminalSmokeConfig()),
  loadProbeConfig: () =>
    NOT_A_SMOKE_BUILD() ? Promise.resolve(null) : loadInputProbeAutomationConfig(),
  loadApp: async () => (await import('./startup-gate.tsx')).default,
  loadSmokeRoot: async () => {
    if (import.meta.env.VITE_TERMINAL_SMOKE_BUILD !== '1') {
      throw new Error('Terminal smoke UI is not included in this build')
    }
    return (await import('./features/terminal/smoke/terminal-smoke-root'))
      .default
  },
  loadProbeRoot: async () => {
    if (import.meta.env.VITE_TERMINAL_SMOKE_BUILD !== '1') {
      throw new Error('Terminal input probe UI is not included in this build')
    }
    return (await import('./experiments/terminal-input-probe/automation-root'))
      .default
  },
  loadRawProbeConfig: () =>
    NOT_A_SMOKE_BUILD() ? Promise.resolve(null) : loadRawInputProbeConfig(),
  loadRemotePromptProbeConfig: () =>
    NOT_A_SMOKE_BUILD() ? Promise.resolve(null) : loadRemotePromptProbeConfig(),
  loadRawProbeRoot: async () => {
    if (import.meta.env.VITE_TERMINAL_SMOKE_BUILD !== '1') {
      throw new Error('Raw input probe UI is not included in this build')
    }
    return (
      await import('./experiments/terminal-raw-input-probe/automation-root')
    ).default
  },
  loadShellProbeConfig: () =>
    NOT_A_SMOKE_BUILD() ? Promise.resolve(null) : loadShellProbeConfig(),
  loadShellProbeRoot: async () => {
    if (import.meta.env.VITE_TERMINAL_SMOKE_BUILD !== '1') {
      throw new Error('Terminal shell probe UI is not included in this build')
    }
    return (await import('./experiments/terminal-shell-probe/automation-root'))
      .default
  },
}
