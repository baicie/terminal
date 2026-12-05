import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  REQUIRED_QUALIFICATION_CASES,
  assessGuiQualification,
  qualificationExitCode,
} from './gui-e2e-qualification.mjs'

function artifacts(cases = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'gui-qualification-'))
  for (const [caseId, report] of Object.entries(cases)) {
    mkdirSync(path.join(root, caseId), { recursive: true })
    writeFileSync(
      path.join(root, caseId, `${caseId}.json`),
      JSON.stringify(report),
    )
  }
  const w4 = cases['w4-visual']
  if (w4 !== undefined) {
    mkdirSync(path.join(root, 'w4'), { recursive: true })
    writeFileSync(
      path.join(root, 'w4', 'w4.json'),
      JSON.stringify({
        identityComplete: true,
        notRun: [],
        failures: [],
        screens: [
          {
            caseId: '01-workspace-1440',
            platform: w4.platform.platform,
            sourceCommit: w4.source.sha,
            sourceFingerprint: w4.provenance.sourceFingerprint,
            runId: w4.runId,
            invocationId: w4.invocationId,
            capturedAt: '2026-01-01T00:00:00.000Z',
            viewport: { width: 1440, height: 900 },
            devicePixelRatio: 2,
            semanticAssertions: ['fixture'],
            verdict: 'PASS',
          },
        ],
      }),
    )
  }
  return root
}

function caseReport(overrides = {}) {
  return {
    runId: 'run-1',
    invocationId: 'run-1/e2e-01',
    provenance: {
      sourceFingerprint: 'b'.repeat(64),
      binarySha256: 'c'.repeat(64),
      buildManifestSha256: 'd'.repeat(64),
      workflowRunId: null,
    },
    platform: { platform: 'win32', arch: 'arm64' },
    source: { sha: 'a'.repeat(40) },
    verdict: 'PASS',
    ...overrides,
  }
}

function completeCases(overrides = {}, reportPlatform = 'win32') {
  return Object.fromEntries(
    REQUIRED_QUALIFICATION_CASES.map(caseId => [
      caseId,
      caseReport({
        invocationId: `run-1/${caseId}`,
        platform: { platform: reportPlatform, arch: 'arm64' },
        ...overrides[caseId],
      }),
    ]),
  )
}

test('all required cases with identity and PASS qualify', () => {
  const report = assessGuiQualification({
    artifactsDir: artifacts(completeCases()),
    platform: 'windows',
  })
  assert.equal(report.status, 'PASS')
  assert.equal(report.passed, REQUIRED_QUALIFICATION_CASES.length)
})

test('a green workflow cannot hide a missing case report', () => {
  const cases = completeCases({}, 'linux')
  delete cases['e2e-10']
  const report = assessGuiQualification({
    artifactsDir: artifacts(cases),
    platform: 'linux',
  })
  assert.equal(report.status, 'NOT_RUN')
  assert.equal(report.notRun, 1)
})

test('a long evidence directory id still satisfies its short case name', () => {
  const cases = completeCases({}, 'darwin')
  const report = assessGuiQualification({
    artifactsDir: artifacts({
      ...Object.fromEntries(
        Object.entries(cases).filter(([caseId]) => caseId !== 'e2e-10'),
      ),
      'e2e-10-sftp-two-host': {
        ...cases['e2e-10'],
        case: 'e2e-10-sftp-two-host',
        invocationId: 'run-1/e2e-10-sftp-two-host',
      },
    }),
    platform: 'darwin',
  })
  assert.equal(report.status, 'PASS')
  assert.equal(
    report.cases.find(entry => entry.case === 'e2e-10').status,
    'PASS',
  )
})

test('a PASS without invocation identity is not qualification evidence', () => {
  const cases = completeCases()
  delete cases['e2e-01'].runId
  const report = assessGuiQualification({
    artifactsDir: artifacts(cases),
    platform: 'windows',
  })
  assert.equal(report.status, 'NOT_RUN')
  assert.match(report.cases[0].reason, /invocation identity/)
})

test('a product failure is FAIL regardless of workflow conclusion', () => {
  const cases = completeCases()
  cases['e2e-04'].verdict = 'FAIL'
  const report = assessGuiQualification({
    artifactsDir: artifacts(cases),
    platform: 'windows',
  })
  assert.equal(report.status, 'FAIL')
  assert.equal(report.failed, 1)
})

test('declared platform gaps are PARTIAL, not PASS', () => {
  const cases = completeCases({}, 'linux')
  cases['e2e-06'].verdict = 'PARTIAL'
  cases['e2e-06'].extra = {
    notRunCount: 1,
    gaps: [{ id: 'native-dialog', reason: 'not drivable', covers: 1 }],
  }
  const report = assessGuiQualification({
    artifactsDir: artifacts(cases),
    platform: 'linux',
  })
  assert.equal(report.status, 'PARTIAL')
  assert.equal(report.partial, 1)
})

test('unexplained NOT_RUN inside a PARTIAL case is FAIL', () => {
  const cases = completeCases({}, 'linux')
  cases['e2e-04'].verdict = 'PARTIAL'
  cases['e2e-04'].extra = {
    notRunCount: 2,
    gaps: [{ id: 'model', reason: 'no endpoint', covers: 1 }],
  }
  const report = assessGuiQualification({
    artifactsDir: artifacts(cases),
    platform: 'linux',
  })
  assert.equal(report.status, 'FAIL')
})

test('a missing display is BLOCKED_EXTERNAL, not a false FAIL', () => {
  const cases = completeCases({}, 'linux')
  for (const caseId of Object.keys(cases)) {
    cases[caseId].verdict = 'BLOCKED_EXTERNAL'
    cases[caseId].notes = 'environment_unavailable: no display'
  }
  const report = assessGuiQualification({
    artifactsDir: artifacts(cases),
    platform: 'linux',
  })
  assert.equal(report.status, 'BLOCKED_EXTERNAL')
})

test('a mixed run or fingerprint cannot qualify', () => {
  const cases = completeCases()
  cases['e2e-02'].runId = 'run-2'
  cases['e2e-02'].invocationId = 'run-2/e2e-02'
  const report = assessGuiQualification({
    artifactsDir: artifacts(cases),
    platform: 'windows',
  })
  assert.equal(report.status, 'FAIL')
  assert.match(
    report.cases.find(entry => entry.case === 'e2e-02').reason,
    /mixed candidate identity/,
  )
})

test('a short fingerprint or a different binary is not the same candidate', () => {
  const cases = completeCases()
  cases['e2e-03'].provenance = {
    ...cases['e2e-03'].provenance,
    binarySha256: 'e'.repeat(64),
  }
  const report = assessGuiQualification({
    artifactsDir: artifacts(cases),
    platform: 'windows',
  })
  assert.equal(report.status, 'FAIL')
  assert.match(
    report.cases.find(entry => entry.case === 'e2e-03').reason,
    /binarySha256/,
  )
})

test('a W4 matrix from another invocation is not qualification evidence', () => {
  const cases = completeCases({}, 'darwin')
  const root = artifacts(cases)
  const matrixPath = path.join(root, 'w4', 'w4.json')
  const matrix = JSON.parse(readFileSync(matrixPath, 'utf8'))
  matrix.screens[0].runId = 'another-run'
  matrix.screens[0].invocationId = 'another-run/w4-visual'
  writeFileSync(matrixPath, JSON.stringify(matrix))
  const report = assessGuiQualification({
    artifactsDir: root,
    platform: 'darwin',
  })
  assert.equal(report.status, 'FAIL')
  assert.match(
    report.cases.find(entry => entry.case === 'w4-visual').reason,
    /w4 screen .* belongs to run another-run/,
  )
})

test('PARTIAL, NOT_RUN and BLOCKED_EXTERNAL are not a zero exit', () => {
  assert.equal(qualificationExitCode('PASS'), 0)
  for (const status of ['FAIL', 'PARTIAL', 'NOT_RUN', 'BLOCKED_EXTERNAL']) {
    assert.equal(qualificationExitCode(status), 1, status)
  }
})
