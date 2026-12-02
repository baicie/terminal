/**
 * The ledger has to survive the crash it exists for.
 *
 * ## Why these are file-level tests
 *
 * The thing under test is a file format across a process death, so the interesting cases
 * are the ones a mock cannot show: a torn final line, a file that was never created, a
 * case that recorded no state. Each is written to a real temporary file and read back.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'

import { readLedger, recordCase } from './case-ledger.mjs'

const dir = mkdtempSync(path.join(os.tmpdir(), 'case-ledger-test-'))
after(() => rmSync(dir, { recursive: true, force: true }))

let counter = 0
function ledgerFile(lines) {
  counter += 1
  const file = path.join(dir, `ledger-${counter}.jsonl`)
  writeFileSync(file, lines.join('\n') + (lines.length > 0 ? '\n' : ''))
  return file
}

describe('readLedger', () => {
  it('counts passed, failed and skipped cases', () => {
    const file = ledgerFile([
      JSON.stringify({ title: 'a', state: 'passed', error: null }),
      JSON.stringify({ title: 'b', state: 'failed', error: 'boom' }),
      JSON.stringify({ title: 'c', state: 'pending', error: null }),
    ])
    assert.deepEqual(
      { ...readLedger(file), entries: undefined },
      { passed: 1, failed: 1, skipped: 1, entries: undefined },
    )
  })

  it('drops a torn final line rather than counting it', () => {
    /*
     * A process killed mid-write leaves a partial JSON line. Counting it would report a
     * case that did not finish as one that did — the direction that makes a crash look
     * like progress.
     */
    const file = ledgerFile([
      JSON.stringify({ title: 'a', state: 'passed', error: null }),
      '{"title":"b","state":"pas',
    ])
    const ledger = readLedger(file)
    assert.equal(ledger.passed, 1)
    assert.equal(ledger.failed, 0)
    assert.equal(ledger.entries.length, 1)
  })

  it('distinguishes "no ledger" from "a ledger with no cases"', () => {
    /*
     * The runner's verdict treats these differently: no file means nothing is known, an
     * empty file means the spec started and no case finished. Collapsing them would let a
     * spec that never loaded be reported the same as one that ran nothing on purpose.
     */
    assert.equal(readLedger(path.join(dir, 'never-written.jsonl')), null)
    assert.deepEqual(readLedger(ledgerFile([])), { passed: 0, failed: 0, skipped: 0, entries: [] })
    assert.equal(readLedger(null), null)
  })

  it('an unknown state is a failure, not a pass', () => {
    // Mocha's states are passed/pending/failed; anything else is not a success and must
    // not be counted as one by a default.
    const file = ledgerFile([JSON.stringify({ title: 'a', state: 'weird', error: null })])
    assert.equal(readLedger(file).failed, 1)
  })
})

describe('recordCase', () => {
  it('appends one line per case and never rewrites the file', () => {
    /*
     * Append-only is what makes a partial ledger meaningful. A document rewritten per case
     * would be truncated to nothing by the same crash the ledger survives.
     */
    const file = path.join(dir, 'append.jsonl')
    process.env.GUI_E2E_CASE_LEDGER = file
    try {
      recordCase({ title: 'a', state: 'passed', error: null })
      recordCase({ title: 'b', state: 'passed', error: null })
    } finally {
      delete process.env.GUI_E2E_CASE_LEDGER
    }
    assert.deepEqual(readLedger(file), {
      passed: 2,
      failed: 0,
      skipped: 0,
      entries: [
        { title: 'a', state: 'passed', error: null },
        { title: 'b', state: 'passed', error: null },
      ],
    })
  })

  it('does nothing without a ledger path, so a hand-run wdio still works', () => {
    delete process.env.GUI_E2E_CASE_LEDGER
    assert.doesNotThrow(() => recordCase({ title: 'a', state: 'passed', error: null }))
  })
})
