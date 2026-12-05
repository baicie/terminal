import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { gateQualificationReports } from './gui-e2e-qualification-gate.mjs'

function report(overrides = {}) {
  return {
    layer: 'gui-qualification',
    status: 'PASS',
    requiredCases: 12,
    passed: 12,
    partial: 0,
    failed: 0,
    notRun: 0,
    blocked: 0,
    candidate: {
      sourceCommit: 'a'.repeat(40),
      sourceFingerprint: 'b'.repeat(64),
      binarySha256: 'c'.repeat(64),
      buildManifestSha256: 'd'.repeat(64),
    },
    ...overrides,
  }
}

function file(value) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'gui-gate-'))
  const name = path.join(directory, 'report.json')
  writeFileSync(name, JSON.stringify(value))
  return name
}

test('the candidate gate requires a pure PASS on every required platform', () => {
  const result = gateQualificationReports({
    windows: file(report()),
    linux: file(report()),
  })
  assert.equal(result.status, 'PASS')
  assert.deepEqual(result.problems, [])
})

test('PARTIAL, NOT_RUN, BLOCKED_EXTERNAL and missing reports fail the candidate gate', () => {
  for (const status of ['PARTIAL', 'NOT_RUN', 'BLOCKED_EXTERNAL', 'FAIL']) {
    const result = gateQualificationReports({
      windows: file(report({ status, passed: 10, partial: 2 })),
      linux: file(report()),
    })
    assert.equal(result.status, 'FAIL', status)
    assert.ok(result.problems.some(problem => problem.startsWith('windows:')))
  }
  const missing = gateQualificationReports({ linux: file(report()) })
  assert.equal(missing.status, 'FAIL')
  assert.ok(missing.problems.some(problem => problem.startsWith('windows:')))
})

test('a report that says PASS with non-PASS counts is rejected', () => {
  const result = gateQualificationReports({
    windows: file(report({ passed: 11, partial: 1 })),
    linux: file(report()),
  })
  assert.equal(result.status, 'FAIL')
  assert.match(result.problems[0], /counts are not a pure PASS/)
})

test('Windows and Linux must describe the same candidate build', () => {
  const result = gateQualificationReports({
    windows: file(report()),
    linux: file(
      report({
        candidate: {
          sourceCommit: 'a'.repeat(40),
          sourceFingerprint: 'b'.repeat(64),
          binarySha256: 'e'.repeat(64),
          buildManifestSha256: 'd'.repeat(64),
        },
      }),
    ),
  })
  assert.equal(result.status, 'FAIL')
  assert.ok(
    result.problems.some(problem =>
      /linux identity differs from windows.*binarySha256/.test(problem),
    ),
  )
})
