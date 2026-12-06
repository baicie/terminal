#!/usr/bin/env node
/**
 * Decide whether one platform's GUI report is qualification evidence.
 *
 * A green workflow is not a platform result: the Windows and Linux jobs are
 * intentionally `continue-on-error` until they have a stable pass record. This
 * gate reads the case report itself and answers with a strict status:
 *
 *   PASS             every required case ran and passed
 *   FAIL             a product case failed or a required case is missing
 *   NOT_RUN          the runner produced no usable case report
 *   BLOCKED_EXTERNAL the harness could prove the platform cannot host the app
 *
 * It never turns a workflow conclusion into evidence.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

export const REQUIRED_QUALIFICATION_CASES = [
  'e2e-01',
  'e2e-02',
  'e2e-03',
  'e2e-04',
  'e2e-05',
  'e2e-06',
  'e2e-07',
  'e2e-08',
  'e2e-09',
  'e2e-10',
  'e2e-11',
  'e2e-12',
  'w4-visual',
]

const SHA256 = /^[a-f0-9]{64}$/
const PLATFORM_ALIASES = {
  darwin: 'darwin',
  macos: 'darwin',
  win32: 'win32',
  windows: 'win32',
  linux: 'linux',
}

function normalisePlatform(value) {
  if (typeof value !== 'string') return null
  return PLATFORM_ALIASES[value.toLowerCase()] ?? value.toLowerCase()
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function caseReport(artifacts, caseId) {
  const direct = path.join(artifacts, caseId, `${caseId}.json`)
  if (existsSync(direct)) return readJson(direct)
  if (!existsSync(artifacts)) return null
  /*
   * A case's directory name is its evidence id, not always its short number.
   *
   * `e2e-10-sftp-two-host-isolation.e2e.mjs` writes
   * `artifacts/e2e-10-sftp-two-host/e2e-10-sftp-two-host.json`, while the
   * qualification contract names the case `e2e-10`. Looking only in
   * `artifacts/e2e-10/` reported a real PASS as "no case report". Accept a
   * directory whose id starts with the case number followed by a separator,
   * and require exactly one match so a duplicate cannot be chosen silently.
   */
  const prefix = `${caseId}-`
  const matches = (() => {
    try {
      return readdirSync(artifacts, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && entry.name.startsWith(prefix))
        .map(entry => entry.name)
    } catch {
      return []
    }
  })()
  if (matches.length === 0) return null
  /*
   * The directory can legitimately hold more than one prefix match: `w4-visual`
   * and `w4-visual-e2e` both start with `w4-visual-`. What must be unique is the
   * *case report*, not the directory. Read every matching report and require
   * exactly one that names this case; two reports are a fail-closed duplicate.
   */
  const candidates = matches
    .map(name => ({
      name,
      report: readJson(path.join(artifacts, name, `${name}.json`)),
    }))
    .filter(entry => entry.report !== null)
  if (candidates.length !== 1) return null
  return candidates[0].report
}

function identityProblems(report) {
  const missing = []
  for (const key of ['runId', 'invocationId']) {
    if (typeof report[key] !== 'string' || report[key].length === 0) missing.push(key)
  }
  const fingerprint = report.provenance?.sourceFingerprint
  if (typeof fingerprint !== 'string' || !SHA256.test(fingerprint)) {
    missing.push('provenance.sourceFingerprint')
  }
  if (
    typeof report.source?.sha !== 'string' ||
    !/^[0-9a-f]{40}$/.test(report.source.sha)
  ) {
    missing.push('source.sha')
  }
  for (const [key, label] of [
    ['binarySha256', 'provenance.binarySha256'],
    ['buildManifestSha256', 'provenance.buildManifestSha256'],
  ]) {
    const value = report.provenance?.[key]
    if (typeof value !== 'string' || !SHA256.test(value)) missing.push(label)
  }
  if (typeof report.platform?.platform !== 'string' || report.platform.platform === '') {
    missing.push('platform.platform')
  }
  return missing
}

/**
 * The immutable facts every qualifying case must agree on.
 *
 * A case report proves "this case passed in one invocation". It does not prove
 * the twelve reports in a directory came from the same invocation, candidate or
 * build. Without this tuple, a stale case from two days ago and a fresh case
 * from another machine sum to a green platform.
 *
 * `runId` is shared by every spec in one runner invocation. `invocationId` is
 * per case and is checked separately: it must start with that same run id.
 * `workflowRunId` is only present on CI and is compared when both sides have it;
 * a local run records `null` and must not be treated as a mismatch.
 */
function candidateTuple(report, platform) {
  return {
    runId: report.runId,
    sourceCommit: report.source.sha,
    sourceFingerprint: report.provenance.sourceFingerprint,
    platform: normalisePlatform(platform),
    architecture: report.platform?.arch ?? null,
    binarySha256: report.provenance?.binarySha256 ?? null,
    buildManifestSha256: report.provenance?.buildManifestSha256 ?? null,
    workflowRunId: report.provenance?.workflowRunId ?? null,
  }
}

function tupleMismatches(reference, candidate) {
  const mismatches = []
  for (const key of [
    'runId',
    'sourceCommit',
    'sourceFingerprint',
    'platform',
    'architecture',
    'binarySha256',
    'buildManifestSha256',
  ]) {
    if (reference[key] !== candidate[key]) {
      mismatches.push(`${key}: ${String(reference[key])} != ${String(candidate[key])}`)
    }
  }
  if (
    reference.workflowRunId !== null &&
    candidate.workflowRunId !== null &&
    reference.workflowRunId !== candidate.workflowRunId
  ) {
    mismatches.push(
      `workflowRunId: ${reference.workflowRunId} != ${candidate.workflowRunId}`,
    )
  }
  return mismatches
}

/**
 * Read the W4 matrix a passing W4 case must agree with.
 *
 * The case report is written by `writeEvidence`, the image-level matrix is written
 * by the spec. They can disagree if the spec wrote one and crashed before the
 * other. A W4 PASS without its matrix is not qualification evidence.
 */
function w4MatrixProblems(artifactsDir, caseReportValue) {
  const matrixPath = path.join(artifactsDir, 'w4', 'w4.json')
  if (!existsSync(matrixPath)) return ['w4 matrix is missing']
  const matrix = readJson(matrixPath)
  if (matrix === null) return ['w4 matrix is not valid JSON']
  const problems = []
  if (matrix.identityComplete !== true) problems.push('w4 identityComplete is not true')
  if (!Array.isArray(matrix.screens) || matrix.screens.length === 0) {
    problems.push('w4 matrix has no screenshots')
  }
  for (const screen of matrix.screens ?? []) {
    for (const key of [
      'caseId',
      'platform',
      'sourceCommit',
      'sourceFingerprint',
      'runId',
      'invocationId',
      'capturedAt',
      'viewport',
      'devicePixelRatio',
      'semanticAssertions',
      'verdict',
    ]) {
      if (
        screen[key] === undefined ||
        screen[key] === null ||
        screen[key] === '' ||
        (Array.isArray(screen[key]) && screen[key].length === 0)
      ) {
        problems.push(`w4 screen ${screen.caseId ?? '?'} is missing ${key}`)
      }
    }
    if (screen.runId !== caseReportValue.runId) {
      problems.push(`w4 screen ${screen.caseId} belongs to run ${screen.runId}`)
    }
    if (screen.sourceFingerprint !== caseReportValue.provenance?.sourceFingerprint) {
      problems.push(`w4 screen ${screen.caseId} has a different fingerprint`)
    }
    if (screen.sourceCommit !== caseReportValue.source?.sha) {
      problems.push(`w4 screen ${screen.caseId} has a different source commit`)
    }
  }
  if (!Array.isArray(matrix.notRun) || matrix.notRun.length > 0) {
    problems.push('w4 matrix records NOT_RUN items')
  }
  if (!Array.isArray(matrix.failures) || matrix.failures.length > 0) {
    problems.push('w4 matrix records failures')
  }
  return problems
}

export function assessGuiQualification({ artifactsDir, platform }) {
  const cases = []
  const referencePlatform = normalisePlatform(platform)
  let reference = null
  let referenceCase = null
  for (const caseId of REQUIRED_QUALIFICATION_CASES) {
    const report = caseReport(artifactsDir, caseId)
    if (report === null) {
      cases.push({ case: caseId, status: 'NOT_RUN', reason: 'no case report' })
      continue
    }
    const missingIdentity = identityProblems(report)
    if (missingIdentity.length > 0) {
      cases.push({
        case: caseId,
        status: 'NOT_RUN',
        reason: `incomplete invocation identity: ${missingIdentity.join(', ')}`,
      })
      continue
    }
    const reportedPlatform = normalisePlatform(report.platform?.platform)
    if (reportedPlatform !== referencePlatform) {
      cases.push({
        case: caseId,
        status: 'FAIL',
        reason: `platform ${report.platform?.platform} does not match the requested ${platform}`,
      })
      continue
    }
    if (
      typeof report.invocationId !== 'string' ||
      !report.invocationId.startsWith(`${report.runId}/`) ||
      report.invocationId.length === report.runId.length + 1
    ) {
      cases.push({
        case: caseId,
        status: 'FAIL',
        reason: `invocationId ${report.invocationId} is not in run ${report.runId}`,
      })
      continue
    }
    if (caseId === 'w4-visual') {
      const problems = w4MatrixProblems(artifactsDir, report)
      if (problems.length > 0) {
        cases.push({
          case: caseId,
          status: 'FAIL',
          reason: problems.join('; '),
        })
        continue
      }
    }
    const tuple = candidateTuple(report, platform)
    if (reference === null) {
      reference = tuple
      referenceCase = caseId
    } else {
      const mismatches = tupleMismatches(reference, tuple)
      if (mismatches.length > 0) {
        cases.push({
          case: caseId,
          status: 'FAIL',
          reason: `mixed candidate identity against ${referenceCase}: ${mismatches.join(', ')}`,
        })
        continue
      }
    }
    if (report.verdict === 'BLOCKED_EXTERNAL') {
      cases.push({
        case: caseId,
        status: 'BLOCKED_EXTERNAL',
        reason: String(report.notes ?? report.error ?? 'the platform is unavailable'),
      })
      continue
    }
    if (report.verdict === 'PASS') {
      cases.push({ case: caseId, status: 'PASS', reason: null })
      continue
    }
    if (report.verdict === 'PARTIAL') {
      const gaps = Array.isArray(report.extra?.gaps) ? report.extra.gaps : []
      const notRun = Number(report.extra?.notRunCount ?? 0)
      const covered = gaps.reduce(
        (total, gap) => total + (Number.isFinite(gap.covers) ? gap.covers : 1),
        0,
      )
      if (notRun > covered) {
        cases.push({
          case: caseId,
          status: 'FAIL',
          reason: `${notRun} NOT_RUN beyond ${covered} declared gap(s)`,
        })
      } else {
        cases.push({ case: caseId, status: 'PARTIAL', reason: 'declared gap' })
      }
      continue
    }
    cases.push({
      case: caseId,
      status: report.verdict === 'FAIL' ? 'FAIL' : 'NOT_RUN',
      reason: `case verdict ${String(report.verdict)}`,
    })
  }

  const failed = cases.filter(entry => entry.status === 'FAIL')
  const passed = cases.filter(entry => entry.status === 'PASS')
  const partial = cases.filter(entry => entry.status === 'PARTIAL')
  const blocked = cases.filter(entry => entry.status === 'BLOCKED_EXTERNAL')
  const notRun = cases.filter(entry => entry.status === 'NOT_RUN')

  let status
  if (failed.length > 0) status = 'FAIL'
  else if (notRun.length > 0) status = 'NOT_RUN'
  else if (blocked.length > 0) status = 'BLOCKED_EXTERNAL'
  else if (partial.length > 0) status = 'PARTIAL'
  else status = 'PASS'

  return {
    layer: 'gui-qualification',
    platform,
    status,
    candidate: reference,
    requiredCases: REQUIRED_QUALIFICATION_CASES.length,
    passed: passed.length,
    partial: partial.length,
    failed: failed.length,
    notRun: notRun.length,
    blocked: blocked.length,
    cases,
  }
}

export function qualificationExitCode(status) {
  /*
   * Only a pure PASS may exit 0.
   *
   * The first version returned 0 for PARTIAL, NOT_RUN and BLOCKED_EXTERNAL, so a
   * green job wrapper could publish "10 passed, 2 partial" as candidate
   * qualification. A diagnostic report may contain those states, but the
   * command's exit status is the admission decision.
   */
  return status === 'PASS' ? 0 : 1
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === import.meta.filename

if (isDirectRun) {
  const argv = process.argv.slice(2)
  const value = name => {
    const index = argv.indexOf(name)
    return index === -1 ? undefined : argv[index + 1]
  }
  const artifacts = value('--artifacts')
  const platform = value('--platform')
  const out = value('--out')
  if (!artifacts || !platform) {
    console.error('usage: gui-e2e-qualification.mjs --artifacts <dir> --platform <name> [--out <file>]')
    process.exit(2)
  }
  const report = assessGuiQualification({ artifactsDir: artifacts, platform })
  const text = `${JSON.stringify(report, null, 2)}\n`
  process.stdout.write(text)
  if (out) {
    const { mkdirSync, writeFileSync } = await import('node:fs')
    mkdirSync(path.dirname(out), { recursive: true })
    writeFileSync(out, text)
  }
  process.exitCode = qualificationExitCode(report.status)
}
