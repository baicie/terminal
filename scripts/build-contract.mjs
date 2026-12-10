// RC Readiness TASK 02 — one place that decides what a build IS.
//
// ## The defect this replaces
//
// Five call sites independently assembled the frontend flag, the Rust feature list and the
// `tauri build` arguments: two workflow steps, `buildFreshTauriBinary`, the GUI E2E runner
// and two documentation strings. They drifted exactly as you would expect:
//
//   * DDQ14 moved twenty test commands behind `smoke-probe`, and **no build call site was
//     updated** — every smoke-evidence build produced a frontend that calls commands the
//     binary does not have, so the app stalled after `main.tsx evaluated` and the runner
//     timed out 210 s later (measured: run 46248678987);
//   * `--features` was written before the `--` separator, where `tauri build` swallows it
//     as its own argument and passes nothing to cargo. Measured: a build that "had the
//     feature" still failed identically to one without it;
//   * `build-verification-evidence.mjs` documented the wrong form in its own comment, so
//     the only written-down command was wrong too.
//
// ## What this module is
//
// A single table of build modes, and one function that turns a mode into the exact argv a
// caller must run. Call sites stop spelling out flags. A test asserts the invariants that
// the drift violated: smoke and GUI-E2E builds carry their feature, production carries
// neither, and `--features` always comes after `--`.

import path from 'node:path'
import process from 'node:process'

/**
 * The three logical build modes.
 *
 * Debug/release is a separate axis: it changes optimisation, not capability.
 */
export const BUILD_MODES = ['production', 'smoke-evidence', 'gui-e2e']

/**
 * Per-mode capabilities. This is the table a reviewer reads to learn what may be in a
 * binary; it is also what `assertBuildMode` checks a real artifact against.
 */
export const MODE_CAPABILITIES = {
  production: {
    frontendEnv: {},
    // Neither probe may be compiled in. A production build that carries one is the
    // defect DDQ14 exists to prevent.
    rustFeatures: [],
    forbiddenFrontendEnv: ['VITE_TERMINAL_SMOKE_BUILD', 'VITE_TERMINAL_GUI_E2E'],
    allowedInRelease: true,
  },
  'smoke-evidence': {
    /*
     * Both halves are required and neither is sufficient alone: the frontend flag makes
     * the bootstrap call the probe commands, the Rust feature makes those commands exist.
     * A build with one and not the other stalls before the first session.
     */
    frontendEnv: { VITE_TERMINAL_SMOKE_BUILD: '1' },
    rustFeatures: ['smoke-probe'],
    forbiddenFrontendEnv: ['VITE_TERMINAL_GUI_E2E'],
    allowedInRelease: false,
  },
  'gui-e2e': {
    // The WebDriver server is a Rust feature; the frontend reads the flag to install the
    // read-only probe. `custom-protocol` is what makes the binary embed `dist/` instead of
    // pointing at a dev server.
    frontendEnv: { VITE_TERMINAL_GUI_E2E: '1' },
    rustFeatures: ['gui-e2e'],
    forbiddenFrontendEnv: ['VITE_TERMINAL_SMOKE_BUILD'],
    allowedInRelease: false,
  },
}

/** Reject a mode string that is not one of the three, naming what is accepted. */
export function assertBuildMode(mode) {
  if (!BUILD_MODES.includes(mode)) {
    throw new Error(
      `unknown build mode ${JSON.stringify(mode)}; expected one of ${BUILD_MODES.join(', ')}`,
    )
  }
  return mode
}

/**
 * The `tauri build` argv for a mode.
 *
 * ## Why `--features` is a separate argument after `--`
 *
 * `tauri build`'s own parser has no `--features`; anything before `--` is either a tauri
 * CLI flag or an error, and cargo only sees what follows the separator. Writing
 * `tauri build --no-bundle --features smoke-probe` therefore compiles **without** the
 * feature and says nothing about it. That was measured: the build succeeded, the feature
 * was absent, and the smoke run timed out exactly as it did with no feature at all.
 *
 * Features are comma-joined into one `--features` argument, which is what cargo expects.
 */
export function buildArguments({
  mode,
  profile = 'debug',
  bundle = false,
  bundles = null,
  target = null,
  extraRustFeatures = [],
  config = null,
  noSign = false,
  ci = false,
}) {
  assertBuildMode(mode)
  const args = ['tauri', 'build']
  if (profile === 'debug') args.push('--debug')
  if (bundles !== null) {
    if (typeof bundles !== 'string' || !/^[a-z]+(?:,[a-z]+)*$/.test(bundles)) {
      throw new Error(`invalid bundle list ${JSON.stringify(bundles)}`)
    }
    args.push('--bundles', bundles)
  } else if (!bundle) {
    args.push('--no-bundle')
  }
  if (target !== null) args.push('--target', String(target))
  if (config !== null) args.push('--config', String(config))
  if (noSign) args.push('--no-sign')
  if (ci) args.push('--ci')
  /*
   * `custom-protocol` is passed explicitly rather than relied on as a tauri default.
   *
   * It is what embeds `dist/` into the binary. A build without it points at `devUrl` and
   * never executes the frontend, which presents as "the app started and nothing happened"
   * — the same symptom as a missing probe feature, from a different cause. Relying on a
   * default that a future tauri release may change is not a contract.
   */
  const features = buildRustFeatures({ mode, extraRustFeatures })
  if (features.length > 0) args.push('--', '--features', features.join(','))
  return args
}

/** The exact Rust feature closure one invocation requests. */
export function buildRustFeatures({ mode, extraRustFeatures = [] }) {
  assertBuildMode(mode)
  if (mode === 'production' && extraRustFeatures.length > 0) {
    throw new Error('production builds may not add test-only Rust features')
  }
  for (const feature of extraRustFeatures) {
    if (typeof feature !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(feature)) {
      throw new Error(`invalid Rust feature ${JSON.stringify(feature)}`)
    }
  }
  return [
    ...new Set([
      ...MODE_CAPABILITIES[mode].rustFeatures,
      ...extraRustFeatures,
      'custom-protocol',
    ]),
  ]
}

/**
 * Where cargo places the product binary for this build.
 *
 * `tauri build --target <triple>` passes the target through to cargo, which writes below
 * `target/<triple>/<profile>`. Reading only `target/<profile>` therefore measured nothing
 * for every cross-compiled build and recorded a null binary hash in the manifest.
 */
export function buildBinaryPath({
  root,
  profile = 'release',
  target = null,
  platform = process.platform,
}) {
  return path.join(
    root,
    'src-tauri',
    'target',
    ...(target === null ? [] : [target]),
    profile,
    platform === 'win32' ? 'terminal.exe' : 'terminal',
  )
}

/** The environment a build of this mode must run with. */
export function buildEnvironment(mode, base = process.env, extraFrontendEnv = {}) {
  assertBuildMode(mode)
  const capabilities = MODE_CAPABILITIES[mode]
  if (mode === 'production' && Object.keys(extraFrontendEnv).length > 0) {
    throw new Error('production builds may not add frontend test environment')
  }
  for (const [key, value] of Object.entries(extraFrontendEnv)) {
    if (!/^VITE_[A-Z0-9_]+$/.test(key)) {
      throw new Error(`invalid frontend environment name ${JSON.stringify(key)}`)
    }
    if (capabilities.forbiddenFrontendEnv.includes(key)) {
      throw new Error(`${mode} builds may not set forbidden frontend flag ${key}`)
    }
    if (typeof value !== 'string') {
      throw new Error(`frontend environment ${key} must be a string`)
    }
  }
  const env = { ...base }
  /*
   * A forbidden flag is **removed**, not merely not-set. A developer shell that exported
   * `VITE_TERMINAL_GUI_E2E=1` earlier would otherwise leak it into a production build:
   * `{...base}` would carry it through, and the build would look right while being wrong.
   */
  for (const key of capabilities.forbiddenFrontendEnv) delete env[key]
  return { ...env, ...capabilities.frontendEnv, ...extraFrontendEnv }
}

/**
 * Whether this mode may be attached to a release.
 *
 * Used by the negative tests: a smoke or GUI-E2E artifact must never be uploaded as a
 * release asset. The check is a table lookup rather than a string comparison at each call
 * site, so adding a mode cannot silently default to "releasable".
 */
export function mayEnterReleasePipeline(mode) {
  return MODE_CAPABILITIES[assertBuildMode(mode)].allowedInRelease === true
}
