#!/usr/bin/env node
// One sample of a local macOS first-terminal cold-start run.
//
// `run-cold-start-stress-sample.mjs` does this for the remote-SSH stress run.
// The n=20 acceptance used in Phase VII has a different readiness definition
// (local PTY, no fixture), and it used to be driven as twenty bare stopwatch
// invocations: each result had no sampleIndex, no environment, and no
// candidate identity, so the summarizer could only count them after someone
// edited the files. This entry point keeps the same collection shape as the
// stress run without changing the product path it measures.
import { execFile } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

import { runLocalColdStartStopwatch } from './run-local-cold-start-stopwatch.mjs'

const [sampleIndex, outputPath, appPath, timeoutArgument] = process.argv.slice(2)
const run = promisify(execFile)

if (
  sampleIndex === undefined ||
  outputPath === undefined ||
  appPath === undefined
) {
  console.error(
    'usage: run-cold-start-local-sample.mjs <index> <output.json> <app-path> [timeout-ms]',
  )
  process.exit(2)
}

const index = Number(sampleIndex)
const timeoutMs =
  timeoutArgument === undefined ? 10_000 : Number(timeoutArgument)
if (!Number.isSafeInteger(index) || index < 1) {
  console.error('sample index must be a positive integer')
  process.exit(2)
}
if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
  console.error('timeout-ms must be a positive integer')
  process.exit(2)
}

const absoluteAppPath = path.resolve(appPath)
const capturedAt = new Date().toISOString()

async function value(command, args) {
  try {
    const { stdout } = await run(command, args, {
      cwd: path.resolve(import.meta.dirname, '..'),
    })
    return stdout.trim()
  } catch {
    return null
  }
}

async function environmentFacts() {
  const [commit, parent, status] = await Promise.all([
    value('git', ['rev-parse', 'HEAD']),
    value('git', ['rev-parse', 'HEAD^']),
    value('git', ['status', '--porcelain', '--untracked-files=no']),
  ])
  return {
    commit: typeof commit === 'string' && /^[a-f0-9]{40}$/.test(commit)
      ? commit
      : null,
    parentCommit: typeof parent === 'string' && /^[a-f0-9]{40}$/.test(parent)
      ? parent
      : null,
    parentCommitSource: parent === null ? 'unknown' : 'git',
    parentCommitReason: parent === null ? 'command-failed' : null,
    workingTreeClean: status === '',
    platform: process.platform,
    arch: process.arch,
    node: process.version,
  }
}

await mkdir(path.dirname(path.resolve(outputPath)), { recursive: true })

try {
  const result = await runLocalColdStartStopwatch({
    appPath: absoluteAppPath,
    timeoutMs,
  })
  const environment = await environmentFacts()
  await writeFile(
    outputPath,
    JSON.stringify({
      ...result,
      sampleIndex: index,
      capturedAt,
      sourceSha: environment.commit,
      sourceParentSha: environment.parentCommit,
      sourceParentShaSource: environment.parentCommitSource,
      sourceParentShaReason: environment.parentCommitReason,
      sourceTreeClean: environment.workingTreeClean,
      timeoutMs,
      environment,
    }),
  )
} catch (error) {
  const message = error instanceof Error ? error.message : String(error)
  const environment = await environmentFacts()
  await writeFile(
    outputPath,
    JSON.stringify({
      ok: false,
      sampleIndex: index,
      capturedAt,
      appPath: absoluteAppPath,
      timeoutMs,
      ...(Array.isArray(error.stages) ? { stages: error.stages } : {}),
      ...(typeof error.binarySha256 === 'string'
        ? { binarySha256: error.binarySha256 }
        : { binarySha256: null,
            binarySha256Reason: 'unavailable' }),
      ...(typeof error.sourceFingerprint === 'string'
        ? { sourceFingerprint: error.sourceFingerprint }
        : { sourceFingerprint: null }),
      sourceSha: environment.commit,
      sourceParentSha: environment.parentCommit,
      sourceParentShaSource: environment.parentCommitSource,
      sourceParentShaReason: environment.parentCommitReason,
      sourceTreeClean: environment.workingTreeClean,
      environment,
      error: message,
    }),
  )
  process.exitCode = 1
}
