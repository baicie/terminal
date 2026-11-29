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

import {
  BUILD_MODES,
  buildArguments,
  buildEnvironment,
  mayEnterReleasePipeline,
} from './build-contract.mjs'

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

async function main() {
  const flags = parseArgs(process.argv.slice(2))
  if (flags.help === true) {
    console.log(
      `usage: build-tauri.mjs --mode <${BUILD_MODES.join('|')}> ` +
        '[--profile debug|release] [--bundle] [--target <triple>] [--print]',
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
  const argv = [
    'tauri',
    'build',
    ...buildArguments({
      mode,
      profile,
      bundle: flags.bundle === true,
      target: typeof flags.target === 'string' ? flags.target : null,
    }).slice(2),
  ]
  const env = buildEnvironment(mode)

  if (flags.print === true) {
    console.log(JSON.stringify({ argv, env: Object.fromEntries(
      Object.entries(env).filter(([key]) => key.startsWith('VITE_')),
    ) }, null, 2))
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

  const child = spawn('pnpm', argv, {
    stdio: 'inherit',
    env,
    shell: process.platform === 'win32',
  })
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', resolve)
  })
  process.exitCode = typeof code === 'number' ? code : 1
}

main().catch(error => {
  console.error(`[build-tauri] ${error.message}`)
  process.exitCode = 1
})
