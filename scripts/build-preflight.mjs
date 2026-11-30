// RC TASK 02.4 — a build's capabilities are tested before anything long runs.
//
// ## The failure this replaces
//
// Run 46248678987 spent 210 s per platform waiting for a timeout that a five-second check
// would have predicted: the binary carried a smoke frontend and no smoke Rust commands, so
// the app stalled after `main.tsx evaluated` and never produced a result file. Three jobs
// burned an hour to learn something the artifact could have said up front.
//
// ## What a preflight can and cannot answer
//
// It answers "does this artifact have the surface the runner is about to drive": the probe
// commands are registered, the frontend is embedded, the profile path resolves inside the
// isolation root. It does **not** answer "does a session work" — that needs a fixture, a
// PTY and a shell, which is what the matrix itself is for.
//
// Keeping the boundary honest matters: a preflight that claimed to prove readiness would be
// read as replacing the matrix, and it does not.

import { existsSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

import { commandsPresent, SMOKE_COMMAND_MARKERS } from './build-manifest.mjs'

/** One thing the artifact was checked for. */
function check(name, ok, detail) {
  return { name, ok: ok === true, detail: detail ?? '' }
}

/**
 * Everything a smoke runner needs from the artifact, checked without starting anything.
 *
 * `expect` names what the caller is about to do, so a production artifact asked to run smoke
 * cases fails here rather than at the first case.
 */
export function preflightArtifact({ binaryFile, distDirectory, expect = 'smoke-evidence' }) {
  const checks = []

  const exists = existsSync(binaryFile)
  checks.push(check('binary exists', exists, binaryFile))
  if (!exists) {
    return { ok: false, checks, reason: `${binaryFile} does not exist; build it first` }
  }

  /*
   * The binary is read as raw bytes. This is the same observation the build manifest makes,
   * and the same one the reuse gate makes — three callers, one definition of "carries the
   * probe", so they cannot disagree about what a smoke build is.
   */
  const smokeCommands = commandsPresent(binaryFile, SMOKE_COMMAND_MARKERS)
  if (expect === 'smoke-evidence') {
    checks.push(
      check(
        'smoke probe commands registered',
        smokeCommands.length > 0,
        smokeCommands.length > 0
          ? `${smokeCommands.length} command(s)`
          : 'none — the frontend will call commands the binary does not register, and the app ' +
            'will stall after "main.tsx evaluated" (measured: run 46248678987, all three platforms)',
      ),
    )
  } else {
    checks.push(
      check(
        'no test surface in a production artifact',
        smokeCommands.length === 0,
        smokeCommands.length === 0 ? 'none' : `found ${smokeCommands.join(', ')}`,
      ),
    )
  }

  const distExists = existsSync(distDirectory)
  checks.push(
    check(
      'frontend is embedded',
      distExists,
      distExists
        ? distDirectory
        : `${distDirectory} does not exist; a binary built without it renders nothing`,
    ),
  )

  /*
   * A `dist` on disk does not prove the **binary** embeds one. The distinguishing string is a
   * chunk file name, which a built binary carries because the assets are compiled in.
   * Measured: `tauri build` binaries carry them; `cargo build --release` without
   * `custom-protocol` carries none and never runs the frontend.
   */
  if (distExists) {
    const contents = readFileSync(binaryFile).toString('latin1')
    const chunks = [...new Set(contents.match(/[A-Za-z0-9_.-]{4,}\.js/g) ?? [])]
    checks.push(
      check(
        'the binary carries its frontend',
        chunks.length > 0,
        chunks.length > 0
          ? `${chunks.length} embedded chunk name(s)`
          : 'no embedded chunk names — built without custom-protocol, so the frontend never runs',
      ),
    )
  }

  const failed = checks.filter(item => !item.ok)
  return {
    ok: failed.length === 0,
    checks,
    reason: failed.length === 0 ? null : failed.map(item => `${item.name}: ${item.detail}`).join('; '),
  }
}

/**
 * Whether the profile the app will use is inside the isolation root.
 *
 * `TERMINAL_GUI_E2E_CONFIG_DIR` is what the app resolves when built with `gui-e2e`, so using
 * it here makes the two sides agree by construction. A profile that does not resolve inside
 * the throwaway root means the run is about to touch a real one, which is the failure
 * `check-gui-e2e-profile-isolation.mjs` exists for — this is the cheap version, before start.
 */
export function preflightProfile({ configDir, home }) {
  const checks = []
  if (configDir === undefined || configDir === '') {
    checks.push(check('config directory is set', false, 'TERMINAL_GUI_E2E_CONFIG_DIR is unset'))
  } else if (home === undefined || home === '') {
    checks.push(check('profile root is set', false, 'GUI_E2E_HOME is unset'))
  } else {
    /*
     * ## `path.resolve` + `startsWith` is the first layer, not the check
     *
     * String comparison answers "does this path start with that one" for the ordinary
     * case and fails open on every interesting one: a symlink inside the profile that
     * points outside it passes the prefix test, and on a case-insensitive volume a
     * differing case is the same directory. The prefix test is kept because it also
     * catches a plainly absolute path, and then the **resolved** paths are compared.
     *
     * `realpath` requires the path to exist, so the profile root is canonicalised (the
     * runner creates it before starting) and the config directory is resolved as far as
     * it exists — a directory the app is about to create cannot escape by existing.
     */
    const resolvedHome = path.resolve(home)
    const resolvedConfig = path.resolve(resolvedHome, configDir)
    const prefixOk =
      resolvedConfig.startsWith(resolvedHome + path.sep) || resolvedConfig === resolvedHome
    checks.push(
      check(
        'config directory is inside the throwaway profile',
        prefixOk,
        `${resolvedConfig} vs ${resolvedHome}`,
      ),
    )
    if (prefixOk) {
      const canonical = canonicalContainment(resolvedHome, resolvedConfig)
      checks.push(check('no symlink escapes the profile', canonical.ok, canonical.detail))
    }
  }
  const failed = checks.filter(item => !item.ok)
  return {
    ok: failed.length === 0,
    checks,
    reason: failed.length === 0 ? null : failed.map(item => `${item.name}: ${item.detail}`).join('; '),
  }
}

/**
 * Compare real paths, tolerating a leaf that does not exist yet.
 *
 * A config directory the app has not created yet still has to be checked: the common
 * escape is `profile/Library -> /Users/someone/Library`, which exists before the app
 * runs. So the deepest existing ancestor is canonicalised and the missing tail is
 * appended verbatim — a missing component cannot be a symlink, because it is not there.
 */
function canonicalContainment(home, target) {
  const realHome = realpathOf(home)
  if (realHome === null) {
    return { ok: false, detail: `${home} does not exist, so containment cannot be established` }
  }
  let existing = target
  const missing = []
  for (;;) {
    const real = realpathOf(existing)
    if (real !== null) {
      const root = realHome.endsWith(path.sep) ? realHome : realHome + path.sep
      const joined = missing.length === 0 ? real : path.join(real, ...missing)
      const inside = joined === realHome || joined.startsWith(root)
      return {
        ok: inside,
        detail: inside
          ? `${joined} resolves inside ${realHome}`
          : `${joined} resolves outside ${realHome} (symlink or junction)`,
      }
    }
    const parent = path.dirname(existing)
    if (parent === existing) {
      return { ok: false, detail: `${target} has no existing ancestor under ${home}` }
    }
    missing.unshift(path.basename(existing))
    existing = parent
  }
}

function realpathOf(target) {
  try {
    return realpathSync.native ? realpathSync.native(target) : realpathSync(target)
  } catch {
    return null
  }
}

/** A one-line summary for a job log, so a reader sees the verdict without the JSON. */
export function describePreflight(result) {
  const passed = result.checks.filter(item => item.ok).length
  return result.ok
    ? `preflight PASS (${passed}/${result.checks.length} checks)`
    : `preflight FAIL — ${result.reason}`
}

/**
 * Is this file the one being run?
 *
 * `import.meta.url.endsWith(basename(argv[1]))` was the first version and it is wrong on a
 * machine where two files share a name in different directories — the module would run its
 * CLI body when imported by a test. Resolving both paths is the comparison that holds.
 */
const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename)

if (isDirectRun) {
  const argv = process.argv.slice(2)
  const flag = name => {
    const index = argv.indexOf(`--${name}`)
    return index >= 0 ? argv[index + 1] : null
  }
  const result = preflightArtifact({
    binaryFile: flag('binary') ?? path.join('src-tauri', 'target', 'debug', 'terminal'),
    distDirectory: flag('dist') ?? 'dist',
    expect: flag('expect') ?? 'smoke-evidence',
  })
  console.log(JSON.stringify(result, null, 2))
  console.error(describePreflight(result))
  process.exitCode = result.ok ? 0 : 1
}
