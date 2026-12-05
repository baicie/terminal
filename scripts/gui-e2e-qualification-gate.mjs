#!/usr/bin/env node
/**
 * Turn platform qualification reports into one candidate admission decision.
 *
 * The native GUI jobs are allowed to keep `continue-on-error` while Windows and
 * Linux are still informational. That makes their job conclusion unusable as an
 * admission signal. This gate reads the two per-platform reports produced by
 * `gui-e2e-qualification.mjs`; a missing report, a PARTIAL, a NOT_RUN or a
 * BLOCKED_EXTERNAL is a candidate failure, not a green wrapper.
 *
 * Usage:
 *   node scripts/gui-e2e-qualification-gate.mjs \
 *     --windows path/to/windows.json --linux path/to/linux.json
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const REQUIRED = ['windows', 'linux']
const identityKeys = [
  'sourceCommit',
  'sourceFingerprint',
  'binarySha256',
  'buildManifestSha256',
]

function candidateIdentity(report) {
  return {
    sourceCommit: report.candidate?.sourceCommit ?? null,
    sourceFingerprint: report.candidate?.sourceFingerprint ?? null,
    binarySha256: report.candidate?.binarySha256 ?? null,
    buildManifestSha256: report.candidate?.buildManifestSha256 ?? null,
  }
}

function readReport(file, label) {
  if (typeof file !== 'string' || file.length === 0) {
    return { status: 'NOT_RUN', reason: `${label} qualification report was not provided` }
  }
  if (!existsSync(file)) {
    return { status: 'NOT_RUN', reason: `${label} qualification report is missing: ${file}` }
  }
  try {
    const report = JSON.parse(readFileSync(file, 'utf8'))
    if (report === null || typeof report !== 'object' || Array.isArray(report)) {
      return { status: 'FAIL', reason: `${label} qualification report is not an object` }
    }
    if (report.status !== 'PASS') {
      return {
        status: report.status ?? 'FAIL',
        reason: `${label} qualification status is ${String(report.status)}`,
        report,
      }
    }
    if (
      report.requiredCases !== 12 ||
      report.passed !== 12 ||
      report.partial !== 0 ||
      report.failed !== 0 ||
      report.notRun !== 0 ||
      report.blocked !== 0
    ) {
      return {
        status: 'FAIL',
        reason:
          `${label} qualification counts are not a pure PASS: ` +
          `${String(report.passed)}/${String(report.requiredCases)} passed, ` +
          `partial=${String(report.partial)}, failed=${String(report.failed)}, ` +
          `notRun=${String(report.notRun)}, blocked=${String(report.blocked)}`,
        report,
      }
    }
    return { status: 'PASS', reason: null, report }
  } catch (error) {
    return {
      status: 'FAIL',
      reason: `${label} qualification report is not valid JSON: ` +
        `${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

export function gateQualificationReports(reports) {
  const platforms = {}
  const problems = []
  let candidate = null
  let candidatePlatform = null
  for (const platform of REQUIRED) {
    const result = readReport(reports[platform], platform)
    platforms[platform] = {
      status: result.status,
      reason: result.reason,
    }
    if (result.status !== 'PASS') problems.push(`${platform}: ${result.reason}`)
    if (result.report) {
      const identity = candidateIdentity(result.report)
      if (candidate === null) {
        candidate = identity
        candidatePlatform = platform
      } else {
        const mismatches = identityKeys.filter(key => candidate[key] !== identity[key])
        if (mismatches.length > 0) {
          problems.push(
            `${platform} identity differs from ${candidatePlatform}: ` +
              mismatches
                .map(key => `${key}(${String(candidate[key])} != ${String(identity[key])})`)
                .join(', '),
          )
        }
      }
    }
  }
  return {
    layer: 'gui-qualification-gate',
    status: problems.length === 0 ? 'PASS' : 'FAIL',
    requiredPlatforms: REQUIRED,
    candidate,
    platforms,
    problems,
  }
}

function parseArgs(argv) {
  const reports = {}
  for (const platform of REQUIRED) {
    const index = argv.indexOf(`--${platform}`)
    reports[platform] = index === -1 ? undefined : argv[index + 1]
  }
  return reports
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === import.meta.filename

if (isDirectRun) {
  const argv = process.argv.slice(2)
  const report = gateQualificationReports(parseArgs(argv))
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  const outIndex = argv.indexOf('--out')
  const out = outIndex === -1 ? undefined : argv[outIndex + 1]
  if (typeof out === 'string' && out.length > 0) {
    mkdirSync(path.dirname(out), { recursive: true })
    writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`)
  }
  if (report.status !== 'PASS') process.exitCode = 1
}
