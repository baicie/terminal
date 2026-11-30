// RC TASK 02.3 — what a build artifact IS, recorded from the build that produced it.
//
// ## Why a manifest and not "the workflow file says so"
//
// The outage this task exists for was a mismatch between what a job believed it built and
// what it built: `VITE_TERMINAL_SMOKE_BUILD=1` in the environment, no `smoke-probe` in the
// binary, and three platforms stalling after `main.tsx evaluated`. Everything that described
// the build was a *claim* written somewhere else; nothing was read back from the artifact.
//
// A manifest is only worth having if it is measured. So every field here comes from one of
// three places, and none of them is the requested configuration:
//
//   * the file system — sizes, hashes, existence;
//   * the binary itself — which probe commands it registers;
//   * `rustc`/`cargo`/`node` — versions actually invoked.
//
// ## What it deliberately does not record
//
// No absolute build path, no hostname, no user. The manifest travels with an artifact that
// may be published; `scripts/check-no-absolute-paths.mjs` exists because strings reach
// bundles through ordinary code, and a provenance file is exactly such a place.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync, readdirSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

export const MANIFEST_SCHEMA_VERSION = 1

/** SHA-256 of a file, read in one pass. */
export function sha256File(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

/**
 * SHA-256 over a directory's files, by relative path.
 *
 * Sorted before hashing so two machines with the same content agree regardless of the order
 * the file system happens to return entries in.
 */
export function sha256Tree(directory) {
  if (!existsSync(directory)) return null
  const files = []
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) files.push(full)
    }
  }
  walk(directory)
  const hash = createHash('sha256')
  for (const file of files) {
    // The relative path is part of the digest: renaming a chunk changes the tree identity.
    hash.update(path.relative(directory, file))
    hash.update('\0')
    hash.update(readFileSync(file))
  }
  return hash.digest('hex')
}

/**
 * The smoke-only command names the binary registers.
 *
 * This is a **read of the artifact**, which is what makes the manifest able to disagree with
 * the request. Measured against two real builds: one occurrence with `--features
 * smoke-probe`, zero without.
 */
export const SMOKE_COMMAND_MARKERS = [
  'terminal_smoke_config',
  'terminal_smoke_reconnect_policy',
  'input_probe_config',
  'raw_input_probe_config',
  'shell_probe_config',
]

export const GUI_E2E_COMMAND_MARKERS = ['terminal_gui_e2e_snapshot', 'wdio_webdriver']

export function commandsPresent(binaryFile, markers) {
  const contents = readFileSync(binaryFile).toString('latin1')
  return markers.filter(marker => contents.includes(marker))
}

/** The versions of the tools that actually ran, not the ones a file asks for. */
export function toolchainVersions({ cwd, env }) {
  const run = (command, args) => {
    try {
      return execFileSync(command, args, { cwd, env, encoding: 'utf8' }).trim()
    } catch {
      // A missing tool is recorded as missing. A manifest that claims a version it could
      // not read is worse than one with a null.
      return null
    }
  }
  return {
    node: process.version,
    rustc: run('rustc', ['--version']),
    cargo: run('cargo', ['--version']),
    pnpm: run('pnpm', ['--version']),
  }
}

/**
 * The commit this build came from, and whether the tree was clean.
 *
 * `dirty: true` is recorded rather than refused: a developer build is legitimate, and a
 * manifest that hid it would make the artifact look reproducible when it is not.
 *
 * ## The fingerprint is the acceptance contract's own
 *
 * `null` here was a gap, not a placeholder: `reuseProblems` could not compare a
 * fingerprint because no build ever recorded one. The value now comes from
 * `check-verification-evidence.mjs` — the same function the acceptance gate uses to
 * decide whether six evidence files describe the current sources. Two implementations
 * of "which files identify this source tree" would drift, and the drift would show up
 * as a build that claims to match evidence which the gate rejects.
 */
export function sourceIdentity({ cwd, env, fingerprint = undefined }) {
  const run = args => {
    try {
      return execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
    } catch {
      return null
    }
  }
  const commit = run(['rev-parse', 'HEAD'])
  const status = run(['status', '--porcelain'])
  return {
    commit,
    dirty: status === null ? null : status.length > 0,
    fingerprint: fingerprint ?? null,
  }
}

/**
 * Build a manifest from a finished build.
 *
 * Every argument describes something that already exists. Nothing here is derived from what
 * was requested — `mode` and the requested features are recorded as *claims* under
 * `requested`, beside the `observed` facts that can contradict them.
 */
export function buildManifest({
  mode,
  profile,
  target,
  cwd,
  env,
  requestedFeatures,
  requestedFrontendEnv,
  distDirectory,
  binaryFile,
  builtAt,
  fingerprint,
}) {
  const observedCommands = existsSync(binaryFile)
    ? commandsPresent(binaryFile, SMOKE_COMMAND_MARKERS)
    : []
  const observedGuiE2E = existsSync(binaryFile)
    ? commandsPresent(binaryFile, GUI_E2E_COMMAND_MARKERS)
    : []
  const source = sourceIdentity({ cwd, env, fingerprint })
  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    builtAt,
    mode,
    profile,
    target: target ?? null,
    platform: process.platform,
    arch: process.arch,
    /* What was asked for. Kept beside the observation so a disagreement is visible. */
    requested: {
      features: [...requestedFeatures].sort(),
      frontendEnv: { ...requestedFrontendEnv },
    },
    /* What the artifact actually is. */
    observed: {
      smokeCommands: observedCommands,
      guiE2ECommands: observedGuiE2E,
      // The two facts the outage turned on, stated as booleans a gate can read.
      hasSmokeProbe: observedCommands.length > 0,
      hasGuiE2E: observedGuiE2E.length > 0,
    },
    source,
    artifacts: {
      distHash: sha256Tree(distDirectory),
      binaryPath: path.basename(binaryFile),
      binarySha256: existsSync(binaryFile) ? sha256File(binaryFile) : null,
      binaryBytes: existsSync(binaryFile) ? statSync(binaryFile).size : null,
    },
    toolchain: toolchainVersions({ cwd, env }),
  }
}

/**
 * Problems where the artifact disagrees with what was requested.
 *
 * Returning a list rather than throwing: a caller may legitimately want to write a manifest
 * describing a wrong build, and the gate is what refuses to *use* it.
 */
export function manifestProblems(manifest) {
  const problems = []
  const wants = manifest.requested.features
  const hasSmoke = manifest.observed.hasSmokeProbe
  const hasGuiE2E = manifest.observed.hasGuiE2E

  if (wants.includes('smoke-probe') && !hasSmoke) {
    problems.push(
      'smoke-probe was requested but the binary registers no smoke commands: the frontend ' +
        'would call commands that do not exist and the app would stall after "main.tsx evaluated"',
    )
  }
  if (wants.includes('gui-e2e') && !hasGuiE2E) {
    problems.push('gui-e2e was requested but the binary carries no WebDriver surface')
  }
  if (manifest.mode === 'production' && (hasSmoke || hasGuiE2E)) {
    problems.push(
      'a production build carries a test surface: this artifact must not be published',
    )
  }
  if (manifest.artifacts.binarySha256 === null) {
    problems.push('the build produced no binary')
  }
  if (manifest.artifacts.distHash === null) {
    problems.push('the build produced no dist: the frontend is not embedded')
  }
  if (manifest.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    problems.push(
      `manifest schema ${manifest.schemaVersion} is not ${MANIFEST_SCHEMA_VERSION}`,
    )
  }
  return problems
}

/**
 * Whether a manifest may be used for a given mode and source commit.
 *
 * Used on the `--reuse-binary` path: a runner that reuses an artifact must check that the
 * artifact is the kind it needs and came from the sources it is about to claim.
 */
export function reuseProblems(manifest, { mode, commit, fingerprint }) {  const problems = []
  if (manifest.mode !== mode) {
    problems.push(
      `the artifact was built in mode ${manifest.mode} but ${mode} was requested`,
    )
  }
  if (commit !== null && manifest.source.commit !== commit) {
    problems.push(
      `the artifact was built from ${manifest.source.commit ?? 'an unknown commit'} but this checkout is ${commit}`,
    )
  }
  if (commit !== null && manifest.source.dirty === true) {
    problems.push(
      'the artifact was built from a dirty tree, so it does not correspond to any commit',
    )
  }
  /*
   * Fingerprint comparison, not a placeholder.
   *
   * The previous line here said comparison "is implemented by
   * check-verification-evidence" and pushed nothing, so a caller that passed a
   * fingerprint got agreement for free. The values now come from the same function
   * the acceptance gate uses, which is what makes the comparison mean something.
   *
   * A `null` on **either** side is a refusal rather than a skip: an artifact with no
   * recorded fingerprint cannot be attributed to any source tree, and a caller with no
   * current fingerprint cannot say what it is about to measure.
   */
  if (fingerprint === null) {
    problems.push('the caller supplied no source fingerprint, so the artifact cannot be attributed')
  } else if (manifest.source.fingerprint === null) {
    problems.push(
      'the artifact records no source fingerprint, so it cannot be attributed to any source tree',
    )
  } else if (manifest.source.fingerprint !== fingerprint) {
    problems.push(
      `the artifact was built from sources ${manifest.source.fingerprint} but this tree is ${fingerprint}`,
    )
  }
  problems.push(...manifestProblems(manifest))
  return problems
}

/**
 * Whether a reused artifact's own files still match the manifest that describes it.
 *
 * ## Why re-reading the manifest is not enough
 *
 * `reuseProblems` compares what the manifest *says* against what the caller expects.
 * That catches "this binary was built in another mode" and "this binary is from another
 * commit", but not "this binary is not the one the manifest describes": a rebuild in
 * place, a partial copy, or a `dist/` regenerated after the build all leave a
 * perfectly consistent manifest sitting next to a different artifact.
 *
 * So the hashes are recomputed here from the files on disk and compared with the
 * recorded ones. `dist` is optional because a caller may legitimately reuse a binary
 * without the directory it was built from — but when it is passed and present, it has
 * to match.
 */
export function artifactProblems(manifest, { binaryFile, distDirectory = undefined }) {
  const problems = []
  if (!existsSync(binaryFile)) {
    problems.push(`the reused binary ${binaryFile} does not exist`)
    return problems
  }
  if (manifest.artifacts.binarySha256 === null) {
    problems.push('the manifest records no binary hash, so the artifact cannot be matched to it')
  } else {
    const actual = sha256File(binaryFile)
    if (actual !== manifest.artifacts.binarySha256) {
      problems.push(
        `the binary on disk is ${actual} but the manifest records ${manifest.artifacts.binarySha256}`,
      )
    }
  }
  if (distDirectory !== undefined && existsSync(distDirectory)) {
    const actual = sha256Tree(distDirectory)
    if (manifest.artifacts.distHash === null) {
      problems.push('the manifest records no dist hash, so the frontend cannot be matched to it')
    } else if (actual !== manifest.artifacts.distHash) {
      problems.push(
        `the dist tree is ${actual} but the manifest records ${manifest.artifacts.distHash}`,
      )
    }
  }
  return problems
}

/** Read a manifest from disk, reporting a missing or unreadable one as a problem. */
export function readManifest(manifestPath) {
  if (!existsSync(manifestPath)) {
    return { manifest: null, problem: `${manifestPath} does not exist; the artifact has no manifest` }
  }
  let parsed
  try {
    parsed = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch (error) {
    return { manifest: null, problem: `${manifestPath} is not readable JSON: ${error.message}` }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { manifest: null, problem: `${manifestPath} is not a manifest object` }
  }
  return { manifest: parsed, problem: null }
}
