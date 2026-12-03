#!/usr/bin/env node
/**
 * Run the GUI soak by wall-clock deadline, on every platform.
 *
 * Build and startup are completed by the workflow before this script runs. The script
 * passes the requested workload duration to the spec, waits for it, then reads the
 * evidence's own timestamps. A build or launch that took ten minutes therefore cannot be
 * counted as ten minutes of stability.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const ROOT = path.resolve(import.meta.dirname, '..')
const EVIDENCE = path.join(
  ROOT,
  'e2e/gui/artifacts/ddq08-phased-soak/ddq08-phased-soak.json',
)

function parseMinutes(argv) {
  const at = argv.indexOf('--minutes')
  const value = at >= 0 ? Number(argv[at + 1]) : Number.NaN
  return Number.isFinite(value) && value > 0 ? value : null
}

const minutes = parseMinutes(process.argv.slice(2))
if (minutes === null) {
  console.error('usage: run-gui-soak.mjs --minutes <30|120|480>')
  process.exit(2)
}

const requestedMs = Math.round(minutes * 60_000)
const startedAt = new Date()
const result = spawnSync(
  process.execPath,
  [
    'scripts/run-gui-e2e.mjs',
    '--no-build',
    '--spec',
    'specs/ddq08-phased-soak.e2e.mjs',
  ],
  {
    cwd: ROOT,
    env: { ...process.env, SOAK_DURATION_MS: String(requestedMs) },
    stdio: 'inherit',
  },
)
const completedAt = new Date()

let evidence = null
try {
  evidence = JSON.parse(readFileSync(EVIDENCE, 'utf8'))
} catch {
  evidence = null
}

const workloadDurationMs = evidence?.extra?.workloadDurationMs ?? null
const completedEnough =
  Number.isFinite(workloadDurationMs) &&
  workloadDurationMs >= requestedMs - 5_000
const record = {
  platform: process.platform,
  arch: process.arch,
  requestedMinutes: minutes,
  requestedMs,
  processStartedAt: startedAt.toISOString(),
  processCompletedAt: completedAt.toISOString(),
  processElapsedMs: completedAt.getTime() - startedAt.getTime(),
  workloadStartedAt: evidence?.extra?.workloadStartedAt ?? null,
  workloadCompletedAt: evidence?.extra?.workloadCompletedAt ?? null,
  workloadDurationMs,
  effectiveMinutes:
    typeof workloadDurationMs === 'number'
      ? Math.round((workloadDurationMs / 60_000) * 10) / 10
      : null,
  cycles: evidence?.extra?.cycles ?? null,
  phases: evidence?.extra?.phases ?? null,
  verdict: evidence?.verdict ?? null,
  exitCode: result.status,
  completedEnough,
}

const out = path.join(ROOT, 'e2e/gui/artifacts/soak-run.json')
mkdirSync(path.dirname(out), { recursive: true })
writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`)
console.log(`[soak] ${JSON.stringify(record)}`)

if (result.error) {
  console.error(
    `[soak] could not start the GUI runner: ${result.error.message}`,
  )
  process.exit(1)
}
if (result.status !== 0) process.exit(result.status ?? 1)
if (!completedEnough) {
  console.error(
    `[soak] workload ran ${record.effectiveMinutes ?? 'unknown'} minute(s) of a requested ` +
      `${minutes}; a run that ended early is not a soak`,
  )
  process.exit(1)
}
if (evidence?.verdict === 'FAIL') process.exit(1)
