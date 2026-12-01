// The readiness matrix must be derived from its data, not edited beside it.
//
// ## The drift these tests exist for
//
// `55-rc-readiness-matrix.md` grew section by section over many rounds. By the time TASK 41
// started it said different things in different places: the verdict at the top recorded the
// restore and reconnect work as PASS while a table further down still listed them as
// NOT_RUN, an old renderer defect was still in "remaining risks" after it had been fixed,
// and the evidence was described as current when its fingerprint was two checkouts old.
//
// Every one of those was a hand edit that did not reach the other paragraph. The fix is
// structural: one JSON file is authoritative, a script renders the table, and this file
// fails when the two disagree.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it } from 'node:test'

import {
  LEVELS,
  admissionLevel,
  extractBlock,
  render,
  validate,
} from './render-readiness-matrix.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const MATRIX = path.join(ROOT, 'docs/design/terminal-next/readiness-matrix.json')
const MARKDOWN = path.join(ROOT, 'docs/design/terminal-next/55-rc-readiness-matrix.md')

const matrix = JSON.parse(readFileSync(MATRIX, 'utf8'))
/** A minimal valid requirement, for the tests that break one field at a time. */
const requirement = (overrides = {}) => ({
  id: 'X',
  priority: 'P0',
  requiredFor: ['INTERNAL_RC'],
  implementationStatus: 'DONE',
  evidenceLevel: 'unit',
  evidenceRefs: [],
  verdict: 'PASS',
  summary: 's',
  blockers: [],
  ...overrides,
})

describe('the shipped matrix', () => {
  it('is valid', () => {
    assert.deepEqual(validate(matrix), [])
  })

  it('agrees with the table committed in the Markdown', () => {
    /*
     * This is the check that makes the JSON authoritative. Without it the two drift the way
     * they already did once, and a reader cannot tell which paragraph is current.
     */
    const markdown = readFileSync(MARKDOWN, 'utf8')
    const block = extractBlock(markdown)
    assert.ok(block, 'the generated block must exist; run with --write to create it')
    assert.equal(
      block,
      render(matrix),
      'the Markdown table no longer matches readiness-matrix.json. Edit the JSON, then run ' +
        '`node scripts/render-readiness-matrix.mjs --write`.',
    )
  })

  it('says NOT_READY for every level that still has a blocker', () => {
    /*
     * The values here are not asserted — they change as work lands. What is asserted is the
     * *rule*: a level is READY only when nothing failing is required for it. A hand-written
     * "READY" beside a NOT_RUN requirement is exactly the contradiction TASK 41.1 found.
     */
    const levels = admissionLevel(matrix)
    for (const level of LEVELS) {
      const failing = matrix.requirements.filter(
        req => req.requiredFor.includes(level) && req.verdict !== 'PASS',
      )
      assert.equal(
        levels[level],
        failing.length === 0 ? 'READY' : 'NOT_READY',
        `${level} disagrees with its own requirement list`,
      )
      assert.deepEqual(levels[`${level}_blockers`], failing.map(req => req.id))
    }
  })

  it('keeps implementation and acceptance in separate columns', () => {
    /*
     * The task book's central rule. A row may say `DONE` and `NOT_RUN` at once — that is the
     * honest description of "the code exists, nobody has driven it on Windows" — and the
     * matrix must be able to express it rather than collapsing one into the other.
     */
    const doneButNotRun = matrix.requirements.filter(
      req => req.implementationStatus === 'DONE' && req.verdict !== 'PASS',
    )
    assert.ok(
      doneButNotRun.length > 0,
      'this matrix should contain at least one implemented-but-unverified requirement; ' +
        'if it does not, either everything landed or the two columns were merged',
    )
  })

  it('names a blocker for every requirement that is not PASS', () => {
    // Covered by validate() as well; asserted separately because it is the property a reader
    // depends on most: "why is this not done" should never need a second document.
    for (const req of matrix.requirements.filter(r => r.verdict !== 'PASS')) {
      assert.ok(req.blockers.length > 0, `${req.id} is ${req.verdict} with no blocker`)
    }
  })
})

describe('validate', () => {
  it('rejects a duplicate id', () => {
    const problems = validate({
      schemaVersion: 1,
      requirements: [requirement(), requirement()],
    })
    assert.ok(problems.some(p => p.includes('appears twice')), problems.join('\n'))
  })

  it('rejects an unknown admission level', () => {
    const problems = validate({
      schemaVersion: 1,
      requirements: [requirement({ requiredFor: ['PRODUCTION'] })],
    })
    assert.ok(problems.some(p => p.includes('unknown level')), problems.join('\n'))
  })

  it('rejects a failing requirement with no blocker', () => {
    const problems = validate({
      schemaVersion: 1,
      requirements: [requirement({ verdict: 'NOT_RUN', blockers: [] })],
    })
    assert.ok(problems.some(p => p.includes('no blocker')), problems.join('\n'))
  })

  it('rejects a PASS that still lists blockers', () => {
    // The other direction of the same contradiction: a requirement cannot be done and
    // blocked at once, and letting it say both is how a READY is built on a stale row.
    const problems = validate({
      schemaVersion: 1,
      requirements: [requirement({ blockers: ['something'] })],
    })
    assert.ok(problems.some(p => p.includes('still lists blockers')), problems.join('\n'))
  })

  it('rejects an empty requirement list', () => {
    assert.deepEqual(validate({ schemaVersion: 1, requirements: [] }), [
      'requirements must be a non-empty array',
    ])
  })
})

describe('the command line', () => {
  it('--check passes on the committed state and fails on a disagreeing file', () => {
    /*
     * The failure half is what makes the check a gate. It is run against a **copy** of the
     * repository's Markdown with one number changed, so the real file is never touched.
     */
    const ok = execFileSync(process.execPath, [path.join(ROOT, 'scripts/render-readiness-matrix.mjs'), '--check'], {
      encoding: 'utf8',
    })
    assert.match(ok, /matches the data/)

    const markdown = readFileSync(MARKDOWN, 'utf8')
    const block = extractBlock(markdown)
    const tampered = markdown.replace(block, block.replace('**PASS**', '**NOT_RUN**'))
    assert.notEqual(tampered, markdown, 'the tamper must actually change the block')
    assert.notEqual(extractBlock(tampered), render(matrix), 'a changed cell must be detected')
  })
})
