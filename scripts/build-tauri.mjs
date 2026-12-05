#!/usr/bin/env node
// RC TASK 02 — the one command a workflow or a developer runs to build a Tauri artifact.
//
//   node scripts/build-tauri.mjs --mode smoke-evidence --profile debug
//   node scripts/build-tauri.mjs --mode production --profile release --target aarch64-apple-darwin
//
// It exists so that no workflow, runner or documentation string assembles `tauri build`
// arguments itself. Five call sites did, they drifted, and DDQ14's feature gate broke every
// platform's smoke evidence for a week without a single test noticing.
//
// `--print` writes the argv and environment instead of running them, which is how the
// contract is asserted in tests and inspected by a person debugging a build.

import { spawn } from 'node:child_process'
import process from 'node:process'

import { writeFileSync } from 'node:fs'
import path from 'node:path'

import {
  BUILD_MODES,
  MODE_CAPABILITIES,
  buildArguments,
  buildEnvironment,
  buildRustFeatures,
  mayEnterReleasePipeline,
} from './build-contract.mjs'
import { buildManifest, manifestProblems } from './build-manifest.mjs'
import { computeSourceFingerprint } from './check-verification-evidence.mjs'

function parseArgs(argv) {
  const flags = {}
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) continue
    const name = token.slice(2)
    const next = argv[index + 1]
    if (next === undefined || next.startsWith('--')) {
      flags[name] = true
    } else {
      flags[name] = next
      index += 1
    }
  }
  return flags
}

function collectValues(argv, name) {
  const values = []
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] !== name) continue
    const next = argv[index + 1]
    if (next === undefined || next.startsWith('--')) {
      throw new Error(`${name} requires a value`)
    }
    values.push(next)
    index += 1
  }
  return values
}

function parseFrontendEnvironment(argv) {
  const environment = {}
  for (const assignment of collectValues(argv, '--frontend-env')) {
    const separator = assignment.indexOf('=')
    if (separator <= 0) {
      throw new Error(
        `--frontend-env expects KEY=VALUE, received ${JSON.stringify(assignment)}`,
      )
    }
    environment[assignment.slice(0, separator)] = assignment.slice(separator + 1)
  }
  return environment
}

async function main() {
  const flags = parseArgs(process.argv.slice(2))
  if (flags.help === true) {
    console.log(
      `usage: build-tauri.mjs --mode <${BUILD_MODES.join('|')}> ` +
        '[--profile debug|release] [--bundles <list> | --bundle] ' +
        '[--target <triple>] [--config <json>] [--extra-feature <name>] ' +
        '[--frontend-env KEY=VALUE] [--no-sign] [--ci] [--print]',
    )
    return
  }
  const mode = flags.mode
  if (typeof mode !== 'string') {
    console.error(`build-tauri: --mode is required (${BUILD_MODES.join(', ')})`)
    process.exitCode = 2
    return
  }
  const profile = flags.profile === 'release' ? 'release' : 'debug'
  const extraRustFeatures = collectValues(process.argv.slice(2), '--extra-feature')
  const extraFrontendEnv = parseFrontendEnvironment(process.argv.slice(2))
  const bundles =
    typeof flags.bundles === 'string' ? flags.bundles : null
  const config = typeof flags.config === 'string' ? flags.config : null
  const noSign = flags['no-sign'] === true
  const ci = flags.ci === true
  const argv = [
    'tauri',
    'build',
    ...buildArguments({
      mode,
      profile,
      bundle: flags.bundle === true,
      bundles,
      target: typeof flags.target === 'string' ? flags.target : null,
      extraRustFeatures,
      config,
      noSign,
      ci,
    }).slice(2),
  ]
  const env = buildEnvironment(mode, process.env, extraFrontendEnv)

  if (flags.print === true) {
    console.log(
      JSON.stringify(
        {
          mode,
          profile,
          argv,
          bundles,
          config,
          noSign,
          ci,
          extraRustFeatures,
          env: Object.fromEntries(
            Object.entries(env).filter(([key]) => key.startsWith('VITE_')),
          ),
        },
        null,
        2,
      ),
    )
    return
  }

  /*
   * A test build is announced as one. A person reading a job log should never have to
   * infer from the flags whether the artifact in hand may be published.
   */
  console.log(
    `[build-tauri] mode=${mode} profile=${profile} ` +
      `releasable=${mayEnterReleasePipeline(mode)}`,
  )
  console.log(`[build-tauri] pnpm ${argv.join(' ')}`)

  /*
   * `cwd` is the repository root, not the caller's directory.
   *
   * Measured: invoked from `packages/frontend`, the build ran that package's `build` script
   * and failed with "node_modules missing" — the `pnpm tauri build` it was meant to run never
   * started, and the wrapper reported the wrong failure. A command whose contract is "build
   * this repository" has to say where the repository is.
   */
  const root = path.resolve(import.meta.dirname, '..')
  /*
   * ## The fingerprint is taken twice, and the pair has to agree
   *
   * A build reads the source tree over several minutes. If a file changes while it
   * runs, the artifact corresponds to no single state of the tree, and any evidence
   * collected against it is evidence about nothing. Recording only a post-build
   * fingerprint would attribute that artifact to whatever the tree happened to look
   * like at the end.
   *
   * So: sample before, sample after, refuse when they differ. The refusal is a failed
   * build rather than a warning, because a build whose provenance cannot be stated is
   * not usable for acceptance — which is the only reason this wrapper records a
   * manifest at all.
   */
  const fingerprintBefore = await computeSourceFingerprint()
  const child = spawn('pnpm', argv, {
    cwd: root,
    stdio: 'inherit',
    env,
    shell: process.platform === 'win32',
  })
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', resolve)
  })
  process.exitCode = typeof code === 'number' ? code : 1

  /*
   * The manifest is written **after** the build and only if it succeeded, because its whole
   * value is describing an artifact that exists. A manifest written before the build would
   * describe an intention.
   */
  if (process.exitCode === 0) {
    /*
     * The product binary carries `.exe` on Windows. The manifest measures this file; a
     * platform-blind `terminal` path would record `binarySha256: null` and the runtime
     * preflight would then refuse the artifact before a single GUI case ran.
     */
    const binaryFile = path.join(
      root,
      'src-tauri',
      'target',
      profile,
      process.platform === 'win32' ? 'terminal.exe' : 'terminal',
    )
    const fingerprintAfter = await computeSourceFingerprint()
    const fingerprintStable = fingerprintBefore === fingerprintAfter
    if (!fingerprintStable) {
      console.error(
        `[build-tauri] BUILD_SOURCE_CHANGED: sources changed during the build ` +
          `(${fingerprintBefore} -> ${fingerprintAfter}); this artifact cannot be attributed`,
      )
    }
    const manifest = buildManifest({
      mode,
      profile,
      target: typeof flags.target === 'string' ? flags.target : null,
      cwd: root,
      env,
      requestedFeatures: buildRustFeatures({ mode, extraRustFeatures }),
      requestedFrontendEnv: {
        ...MODE_CAPABILITIES[mode].frontendEnv,
        ...extraFrontendEnv,
      },
      distDirectory: path.join(root, 'dist'),
      binaryFile,
      builtAt: new Date().toISOString(),
      fingerprint: fingerprintAfter,
    })
    const manifestPath = path.join(
      root,
      'src-tauri',
      'target',
      profile,
      'build-manifest.json',
    )
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
    console.log(`[build-tauri] manifest ${path.relative(root, manifestPath)}`)
    const problems = manifestProblems(manifest)
    if (!fingerprintStable) {
      problems.push(
        'the source tree changed during the build, so the artifact does not correspond to ' +
          `any one commit (${fingerprintBefore} -> ${fingerprintAfter})`,
      )
    }
    if (problems.length > 0) {
      /*
       * A disagreement between the request and the artifact fails the build. This is the
       * gate the outage needed: the three platform jobs would have stopped here with
       * "registers no smoke commands" instead of timing out 210 s later.
       */
      for (const problem of problems)
        console.error(`[build-tauri] BUILD_CONTRACT_MISMATCH: ${problem}`)
      process.exitCode = 1
    }
  }
}

main().catch(error => {
  console.error(`[build-tauri] ${error.message}`)
  process.exitCode = 1
})
