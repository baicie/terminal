/**
 * The case ledger: what actually executed, recorded where wdio cannot lose it.
 *
 * ## The problem this solves
 *
 * The runner judges a spec on the wdio JSON report — how many cases ran, how many failed,
 * how many were skipped. That report is written by `onRunnerEnd`, and **`onRunnerEnd` does
 * not run when the session dies**:
 *
 *   Measured on `rc-task04-restore`: every assertion passed, the evidence recorded
 *   `verdict: PASS` with the old process exited and the new one started, and the report
 *   file was **0 bytes** — because wdio's teardown threw `Failed launching test session`
 *   after the case finished. The counts were not zero; they were never written.
 *
 * Treating "no report" as "no cases ran" is therefore wrong in one direction, and treating
 * it as "all cases passed" is wrong in the other. Neither is a fact.
 *
 * ## What is recorded instead
 *
 * `afterTest` runs once per case and is the last point at which the case's outcome is
 * known. Each case appends one line to a file the runner names. The file survives the
 * session dying, so the runner can read the same facts the reporter would have written —
 * and they come from wdio's own result object, not from anything a spec says about itself.
 *
 * ## Why one line per case and not a rewritten JSON document
 *
 * Append-only is what makes a partial file meaningful: three lines mean three cases
 * finished, and a crash between cases leaves the earlier lines intact. A document
 * rewritten on every case would be truncated to nothing by the same crash it needs to
 * survive.
 */
import { appendFileSync, readFileSync } from 'node:fs'

/** Where the ledger lives. The runner sets this; without it nothing is recorded. */
export function ledgerPath() {
  return process.env.GUI_E2E_CASE_LEDGER ?? null
}

/**
 * Append one case's outcome.
 *
 * Called from `afterTest`. A missing ledger path is not an error — a developer running
 * `npx wdio` by hand has no runner to read it — so the hook stays usable either way.
 */
export function recordCase({ title, state, error }) {
  const file = ledgerPath()
  if (file === null) return
  const entry = {
    title: title ?? null,
    state: state ?? null,
    error: error ?? null,
  }
  try {
    appendFileSync(file, `${JSON.stringify(entry)}\n`)
  } catch {
    // A ledger that cannot be written must not fail the case. The runner will read no
    // entries and report `NO_LEDGER`, which is the honest outcome.
  }
}

/**
 * Read a ledger back into counts, or `null` when there is none.
 *
 * `null` and `{passed: 0}` are different answers: the first means "nothing was recorded",
 * the second means "the ledger exists and records no cases". A spec whose every case
 * failed to even start produces the second, and a spec that never loaded produces the
 * first.
 */
export function readLedger(file) {
  if (file === null) return null
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return null
  }
  const entries = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      entries.push(JSON.parse(line))
    } catch {
      /*
       * A torn final line is expected when the process was killed mid-write. Dropping it
       * is right: the case it describes did not finish, so it is not a passed case.
       */
    }
  }
  const counts = { passed: 0, failed: 0, skipped: 0 }
  for (const entry of entries) {
    if (entry.state === 'passed') counts.passed += 1
    else if (entry.state === 'pending' || entry.state === 'skipped') counts.skipped += 1
    else counts.failed += 1
  }
  return { ...counts, entries }
}
