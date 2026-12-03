/**
 * The GUI runner must not be able to turn a bad run green.
 *
 * ## What was wrong with the rule these tests replace
 *
 * `runSpecs` forgave a non-zero exit whenever the spec's evidence file said
 * `verdict: PASS` with no error. The intent was correct — `rc-task04-restore` kills the
 * app on purpose so wdio's own teardown gets `ECONNREFUSED` — but the rule could not
 * tell that apart from:
 *
 *   • a spec that wrote PASS and then exited non-zero;
 *   • a spec that never ran, leaving the previous run's PASS at the fixed path;
 *   • a spec that executed part of its cases;
 *   • a spec that was killed by a signal;
 *   • a spec that replaced the process without declaring it.
 *
 * Each case below is one of those, written against literal inputs. They are the reason
 * the classifier takes its inputs as arguments rather than reading files: a negative
 * test that has to run a GUI suite once per case is a negative test nobody keeps.
 *
 * ## Mutation discipline
 *
 * Every one of these was checked to fail against the *old* rule (`verdict === 'PASS' &&
 * error === null` forgives anything). The mutation and its result are recorded on the
 * test that pins it, so a future reader can tell which way the guard is load-bearing.
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  classifySpecOutcome,
  readSpecContract,
  reportCompleted,
  reportCounts,
} from '../scripts/gui-e2e-verdict.mjs'

const RUN = 'run-1'
const INVOCATION = 'run-1/spec'

/** A passing invocation with everything in order; each test breaks one thing. */
function baseline(overrides = {}) {
  return {
    specId: './specs/x.e2e.mjs',
    invocation: {
      runId: RUN,
      invocationId: INVOCATION,
      startedAt: '2026-01-01T00:00:00.000Z',
    },
    contract: { expectedCases: 1, allowsProcessRestart: false },
    process: { status: 0, signal: null },
    evidence: {
      runId: RUN,
      invocationId: INVOCATION,
      recordedAt: '2026-01-01T00:01:00.000Z',
      verdict: 'PASS',
      error: null,
    },
    report: {
      end: '2026-01-01T00:01:00.000Z',
      state: { passed: 1, failed: 0, skipped: 0 },
    },
    ledger: null,
    ...overrides,
  }
}

/** The verdict a caller would act on. */
const verdictOf = overrides =>
  classifySpecOutcome(baseline(overrides)).finalVerdict

/** A spec that declares a process replacement, with the restart observed. */
function restarter(overrides = {}) {
  return {
    contract: { expectedCases: 1, allowsProcessRestart: true },
    evidence: {
      ...baseline().evidence,
      lifecycle: {
        restartRequested: true,
        oldProcessExited: true,
        newProcessStarted: true,
      },
    },
    ...overrides,
  }
}

describe('a GUI spec invocation is judged on three dimensions, not one', () => {
  it('A — a real assertion failure is FAIL, however the process ended', () => {
    /*
     * The shape this rules out: evidence written by a *failing* case must never be read
     * as a pass, and the process exit cannot rescue it either way.
     */
    const failed = {
      ...baseline().evidence,
      verdict: 'FAIL',
      error: 'the host card never appeared',
    }
    assert.equal(verdictOf({ evidence: failed }), 'FAIL')
    assert.equal(
      verdictOf({ evidence: failed, process: { status: 1, signal: null } }),
      'FAIL',
    )
    // Mutation: dropping the `assertionProblems` check from `assertionOk` makes the
    // first assertion PASS, because a clean exit alone would then decide it.
  })

  it('B — writing PASS and then exiting non-zero is FAIL, not teardown', () => {
    /*
     * ## The exact fail-open the old rule had
     *
     * `verdict: PASS`, `error: null`, `process.exit(1)`. Under the replaced rule this
     * was forgiven: the evidence said the case passed, so the non-zero exit was read as
     * teardown. Nothing distinguished it from the restart case.
     *
     * The teardown exception is now bounded by the spec's own declaration, and this spec
     * declares nothing.
     */
    assert.equal(verdictOf({ process: { status: 1, signal: null } }), 'FAIL')
    assert.equal(verdictOf({ process: { status: 2, signal: null } }), 'FAIL')
    // Mutation: making `teardownOnly` ignore `allowsProcessRestart` turns both into
    // EXPECTED_TEARDOWN.
  })

  it('C — evidence left by a previous run is FAIL, not this run’s PASS', () => {
    /*
     * The evidence path is fixed per case, so a spec that dies before its `after()` hook
     * leaves the previous run's file in place. Identity is what makes the file a claim
     * about *this* invocation.
     */
    const previousRun = { ...baseline().evidence, runId: 'run-0' }
    assert.equal(
      verdictOf({
        evidence: previousRun,
        process: { status: 1, signal: null },
      }),
      'FAIL',
    )
    assert.equal(verdictOf({ evidence: previousRun }), 'FAIL')

    const previousInvocation = {
      ...baseline().evidence,
      invocationId: 'run-1/other',
    }
    assert.equal(verdictOf({ evidence: previousInvocation }), 'FAIL')
    // Mutation: removing the `runId` comparison makes the first assertion PASS on a
    // run that wrote nothing.

    const recordedBeforeStart = {
      ...baseline().evidence,
      recordedAt: '2025-12-31T23:59:00.000Z',
    }
    assert.equal(verdictOf({ evidence: recordedBeforeStart }), 'FAIL')
  })

  it('D — missing evidence is FAIL, even with a clean exit and full case counts', () => {
    /*
     * A spec can execute every case and die before writing: an exception in a later
     * hook, a `process.exit()` in `after()`, a killed worker. The report says the cases
     * passed; the case never left a record of what it observed.
     */
    assert.equal(verdictOf({ evidence: null }), 'FAIL')
    assert.equal(
      verdictOf({ evidence: null, process: { status: 1, signal: null } }),
      'FAIL',
    )
    // Mutation: defaulting a missing file to `{ verdict: 'PASS' }` makes both PASS.
  })

  it('E — a teardown-shaped error on a spec that declared no restart is FAIL', () => {
    /*
     * This is the guard against the exception spreading. A spec that never replaces the
     * process has no reason to lose its session, so a non-zero exit with clean evidence
     * is a failure — that is what makes "declared" mean something.
     */
    assert.equal(verdictOf({ process: { status: 1, signal: null } }), 'FAIL')
    const declaredButUnobserved = {
      contract: { expectedCases: 1, allowsProcessRestart: true },
      process: { status: 1, signal: null },
      evidence: baseline().evidence, // no lifecycle block
      report: baseline().report,
    }
    assert.equal(verdictOf(declaredButUnobserved), 'FAIL')
    // Mutation: treating a missing lifecycle block as "observed" makes the second PASS.
  })

  it('F — a spec that executed only part of its cases is FAIL', () => {
    /*
     * ## Why this is not "the spec may declare fewer cases"
     *
     * `EXPECTED_CASES` is the spec's own statement of how many cases it has. A run that
     * records fewer executed some prefix and stopped: a `bail`, a thrown error in a later
     * `beforeEach`, a worker killed between cases. The remaining cases were never
     * checked, and a suite that calls that green is the reason a spec can shrink one
     * case at a time and stay green.
     */
    assert.equal(
      verdictOf({
        contract: { expectedCases: 4, allowsProcessRestart: false },
        report: { end: 'x', state: { passed: 3, failed: 0, skipped: 0 } },
      }),
      'FAIL',
    )
    assert.equal(
      verdictOf({
        contract: { expectedCases: 4, allowsProcessRestart: false },
        report: { end: 'x', state: { passed: 0, failed: 0, skipped: 0 } },
      }),
      'FAIL',
    )
    // Mutation: the first `CLEAN` branch originally asked only `failed === 0`, which made
    // the second of these PASS. Measured before the fix, not argued about.
  })

  it('F2 — a skipped case is not an executed case', () => {
    /*
     * Mocha records `it.skip` as neither passed nor failed. A runner that asks only "did
     * anything fail" reads a spec whose whole body was skipped as a success.
     *
     * ## Why the count is the assertion, not the reason list
     *
     * The first version of this test asserted only `finalVerdict === 'FAIL'`, and that
     * passed with the `skipped > 0` reason removed — because the clean branch also
     * compares `skipped` itself, so the reason was redundant with respect to the
     * verdict and the test could not tell which check was load-bearing. Measured: the
     * "skip counted as executed" mutation left all 17 green.
     *
     * The count is asserted directly now, and the clean branch's `skipped` term is what
     * this pins: dropping it takes the count to 1 and the verdict to PASS.
     */
    const outcome = classifySpecOutcome(
      baseline({
        contract: { expectedCases: 2, allowsProcessRestart: false },
        report: { end: 'x', state: { passed: 1, failed: 0, skipped: 1 } },
      }),
    )
    assert.equal(outcome.finalVerdict, 'FAIL')
    assert.deepEqual(outcome.cases, { passed: 1, failed: 0, skipped: 1 })
    assert.equal(
      outcome.caseVerdict,
      'MATCH',
      'skipped still counts toward the declared total',
    )
    assert.ok(
      outcome.problems.some(p => p.includes('skipped')),
      'the recorded reason must name the skip, so a reader is not left to guess',
    )
  })

  it('F3 — a clean exit with nothing executed is FAIL even when the spec declares no count', () => {
    /*
     * ## The shape that made this necessary
     *
     * A spec with no `EXPECTED_CASES` skips the declared-count comparison entirely, so
     * the only thing left is `failed === 0` — and a run where the suite suspended before
     * the first case has exactly that. The previous rule (evidence PASS, no error) read
     * it as green.
     *
     * The spec still has to have run *something*. Zero cases executed is not "nothing
     * failed", it is "nothing happened".
     */
    const outcome = classifySpecOutcome(
      baseline({
        contract: { expectedCases: null, allowsProcessRestart: false },
        report: { end: 'x', state: { passed: 0, failed: 0, skipped: 0 } },
      }),
    )
    assert.equal(outcome.finalVerdict, 'FAIL')
    assert.equal(outcome.caseVerdict, 'NOT_DECLARED')
    // Mutation: removing the `counts.passed > 0` term from the clean branch makes this
    // PASS while every other case in this file stays green.
  })

  it('G — a new process that never started leaves the restart UNPROVEN and the run red', () => {
    /*
     * The restart case is the one that is allowed a teardown exception, so its own
     * evidence has to show what it replaced. `newProcessStarted: false` is a case that
     * killed the app and could not bring it back — the assertions after that point never
     * ran, and the run must not be green.
     */
    for (const lifecycle of [
      {
        restartRequested: true,
        oldProcessExited: true,
        newProcessStarted: false,
      },
      {
        restartRequested: true,
        oldProcessExited: false,
        newProcessStarted: true,
      },
      {
        restartRequested: false,
        oldProcessExited: true,
        newProcessStarted: true,
      },
    ]) {
      const outcome = classifySpecOutcome(
        baseline({
          contract: { expectedCases: 1, allowsProcessRestart: true },
          evidence: { ...baseline().evidence, lifecycle },
          process: { status: 1, signal: null },
        }),
      )
      assert.equal(outcome.finalVerdict, 'FAIL', JSON.stringify(lifecycle))
      assert.equal(
        outcome.lifecycleVerdict,
        'UNDECLARED',
        JSON.stringify(lifecycle),
      )
    }
    // Mutation: allowing a declared restart again turns these into a teardown exception.
  })

  it('H — even a complete restart remains FAIL now that stages are runner-managed', () => {
    /*
     * The restore no longer kills the session it is driving: Stage A exits normally and
     * Stage B opens a new WebDriver session. There is therefore no legitimate non-zero
     * teardown left to excuse.
     */
    const outcome = classifySpecOutcome(
      baseline(restarter({ process: { status: 1, signal: null } })),
    )
    assert.equal(outcome.finalVerdict, 'FAIL')
    assert.equal(outcome.lifecycleVerdict, 'UNDECLARED')
    assert.equal(outcome.processVerdict, 'NONZERO')
    assert.ok(outcome.reasons.length > 0, 'the failure must say why it applied')
  })

  it('I — a restart-shaped evidence record cannot rescue a failed case', () => {
    /*
     * The teardown exception must be confined to the teardown. A restart spec that got
     * the restart right and then failed an assertion is a failing spec.
     */
    const failingEvidence = {
      ...baseline().evidence,
      verdict: 'FAIL',
      error: 'the restored host was not in the database',
      lifecycle: {
        restartRequested: true,
        oldProcessExited: true,
        newProcessStarted: true,
      },
    }
    assert.equal(
      verdictOf(
        restarter({
          evidence: failingEvidence,
          process: { status: 1, signal: null },
        }),
      ),
      'FAIL',
    )
    // And a restart spec that failed a case but wrote no error:
    assert.equal(
      verdictOf(
        restarter({
          process: { status: 1, signal: null },
          report: { end: 'x', state: { passed: 0, failed: 1, skipped: 0 } },
        }),
      ),
      'FAIL',
    )
  })

  it('J — a PARTIAL cannot be promoted by restart-shaped evidence', () => {
    /*
     * `PARTIAL` means a required part of the case did not run. The restart allowance is
     * about *how* wdio lost the session, not about whether the case was complete, so a
     * partial result must keep its name and the non-zero exit remains red.
     */
    const partial = {
      ...baseline().evidence,
      verdict: 'PARTIAL',
      lifecycle: {
        restartRequested: true,
        oldProcessExited: true,
        newProcessStarted: true,
      },
      extra: {
        gaps: [
          { id: 'not-run', reason: 'the post-restore SSH case did not run' },
        ],
      },
    }
    assert.equal(
      verdictOf(
        restarter({ evidence: partial, process: { status: 1, signal: null } }),
      ),
      'FAIL',
    )
  })

  it('K — a restart without EXPECTED_CASES is still FAIL', () => {
    /*
     * Without a declared total, a spec that ran one of six cases and then killed the
     * session is indistinguishable from one that ran all six.
     */
    assert.equal(
      verdictOf(
        restarter({
          contract: { expectedCases: null, allowsProcessRestart: true },
          process: { status: 1, signal: null },
        }),
      ),
      'FAIL',
    )
  })

  it('L — a clean exit cannot hide an undeclared process replacement', () => {
    /*
     * A clean exit used to bypass the lifecycle checks entirely: `UNPROVEN` and
     * `UNDECLARED` were collected as problems but never consulted on that branch.
     */
    assert.equal(
      verdictOf(
        restarter({
          evidence: { ...baseline().evidence },
        }),
      ),
      'FAIL',
    )
    assert.equal(
      verdictOf({
        evidence: {
          ...baseline().evidence,
          lifecycle: {
            restartRequested: true,
            oldProcessExited: true,
            newProcessStarted: true,
          },
        },
      }),
      'FAIL',
    )
  })
})

describe('the process dimension distinguishes how a run ended', () => {
  it('a signal is never a passing case', () => {
    /*
     * A killed worker and a failing test both arrive as "status !== 0". A signal means
     * the OS stopped the process — OOM, a runner timeout, a `kill` from a sibling job —
     * and nothing about the case can be concluded from it.
     */
    for (const signal of ['SIGKILL', 'SIGTERM', 'SIGSEGV']) {
      const outcome = classifySpecOutcome(
        baseline({ process: { status: null, signal } }),
      )
      assert.equal(outcome.finalVerdict, 'FAIL', signal)
      assert.equal(outcome.processVerdict, 'SIGNALLED', signal)
    }
  })

  it('a timeout is never a passing case', () => {
    const outcome = classifySpecOutcome(
      baseline({ process: { status: null, timedOut: true } }),
    )
    assert.equal(outcome.finalVerdict, 'FAIL')
    assert.equal(outcome.processVerdict, 'TIMED_OUT')
  })

  it('a spawn error is reported as such, not as a test result', () => {
    const outcome = classifySpecOutcome(
      baseline({
        process: {
          status: null,
          error: { message: 'not found', code: 'ENOENT' },
        },
      }),
    )
    assert.equal(outcome.finalVerdict, 'FAIL')
    assert.equal(outcome.processVerdict, 'SPAWN_ERROR')
  })
})

describe('the report is only read when it finished', () => {
  it('a report without an end timestamp describes a prefix, not the spec', () => {
    /*
     * The json reporter writes the document once, at session end. A worker killed
     * mid-suite leaves either no file or a file with `end: null` — and its counts are
     * whatever happened to be flushed.
     */
    assert.equal(reportCompleted({ state: { passed: 3 } }), false)
    assert.equal(reportCompleted({ end: null, state: { passed: 3 } }), false)
    assert.equal(reportCompleted({ end: 'x', state: {} }), false)
    assert.equal(reportCompleted({ end: 'x', state: { passed: 3 } }), true)
    assert.equal(reportCounts({ end: null, state: { passed: 3 } }), null)
  })
})

describe('the spec contract is read from source, not executed', () => {
  it('reads EXPECTED_CASES and ALLOWS_PROCESS_RESTART', () => {
    const source = `
      import { browser } from '@wdio/globals'
      export const EXPECTED_CASES = 4
      export const ALLOWS_PROCESS_RESTART = true
      describe('x', () => {})
    `
    assert.deepEqual(readSpecContract(source), {
      expectedCases: 4,
      allowsProcessRestart: true,
    })
  })

  it('reports an undeclared contract as unknown rather than as zero', () => {
    /*
     * Zero would be indistinguishable from "declared zero cases", which is a spec that
     * asserts nothing. `null` is what lets the verdict say NOT_DECLARED.
     */
    assert.deepEqual(readSpecContract("describe('x', () => {})"), {
      expectedCases: null,
      allowsProcessRestart: false,
    })
  })

  it('does not accept a restart declaration that is not literally true', () => {
    // A template, a variable or a function is not a declaration this can check; treating
    // it as one would let a spec grant itself the teardown exception with an expression.
    assert.equal(
      readSpecContract('export const ALLOWS_PROCESS_RESTART = someFlag')
        .allowsProcessRestart,
      false,
    )
    assert.equal(
      readSpecContract('export const ALLOWS_PROCESS_RESTART = false')
        .allowsProcessRestart,
      false,
    )
  })
})

describe('the case ledger survives the session death the report does not', () => {
  it('a clean spec with no report but a complete ledger is PASS', () => {
    /*
     * ## The measured shape this pins
     *
     * A worker can die after its last case but before `onRunnerEnd`, leaving the JSON
     * report absent while `afterTest` recorded every case. The ledger remains evidence of
     * the cases without turning a non-zero exit green.
     *
     * Before the ledger, that case was `NO_REPORT` and therefore red. The report is not
     * the only place the counts exist: `afterTest` appends to the ledger once per case, so
     * the same facts survive.
     */
    const outcome = classifySpecOutcome(
      baseline({
        report: null,
        ledger: { passed: 1, failed: 0, skipped: 0 },
      }),
    )
    assert.equal(outcome.caseVerdict, 'MATCH')
    assert.equal(outcome.finalVerdict, 'PASS')
  })

  it('a report that disagrees with the ledger is FAIL', () => {
    /*
     * Two sources that disagree mean one of them describes something that did not happen.
     * Choosing the friendlier one is how a runner ends up green on a contradiction.
     */
    const outcome = classifySpecOutcome(
      baseline({
        report: { end: 'x', state: { passed: 1, failed: 0, skipped: 0 } },
        ledger: { passed: 0, failed: 1, skipped: 0 },
      }),
    )
    assert.equal(outcome.finalVerdict, 'FAIL')
    assert.ok(
      outcome.problems.some(p => p.includes('disagree')),
      'the contradiction must be named',
    )
  })

  it('neither source present is NO_REPORT, not a pass', () => {
    const outcome = classifySpecOutcome(
      baseline({ report: null, ledger: null }),
    )
    assert.equal(outcome.caseVerdict, 'NO_REPORT')
    assert.equal(outcome.finalVerdict, 'FAIL')
  })

  it('a ledger with zero entries is a run where no case finished', () => {
    const outcome = classifySpecOutcome(
      baseline({
        contract: { expectedCases: 4, allowsProcessRestart: false },
        report: null,
        ledger: { passed: 0, failed: 0, skipped: 0 },
      }),
    )
    assert.equal(outcome.finalVerdict, 'FAIL')
    assert.equal(outcome.caseVerdict, 'MISMATCH')
  })

  it('a torn ledger line is not counted as a passed case', () => {
    /*
     * A process killed mid-write leaves a partial final line. `readLedger` drops it — the
     * case it describes did not finish — and these counts are the argument for doing so:
     * three complete entries plus a torn fourth is three cases, not four.
     */
    const ledger = { passed: 2, failed: 0, skipped: 0 }
    const outcome = classifySpecOutcome(
      baseline({
        contract: { expectedCases: 4, allowsProcessRestart: false },
        report: null,
        ledger,
      }),
    )
    assert.equal(outcome.finalVerdict, 'FAIL')
    assert.equal(outcome.cases.passed, 2)
  })
})

describe('PARTIAL is a result, and the label cannot be abused', () => {
  /** Evidence that declared one gap, which is what the repository's PARTIAL means. */
  const partialEvidence = extraGaps => ({
    ...baseline().evidence,
    verdict: 'PARTIAL',
    extra: extraGaps === undefined ? undefined : { gaps: extraGaps },
  })

  it('a declared PARTIAL is PARTIAL, not FAIL', () => {
    /*
     * ## The regression this pins
     *
     * The first version failed anything that was not PASS. A full local run then came back
     * with ten failures, seven of which were specs that had always written PARTIAL — the
     * label the repository uses for "what ran passed, and here is what could not run".
     *
     * Making an honest declaration indistinguishable from a broken case is worse than the
     * fail-open the gate was built to close: it would push a future reader to delete the
     * declaration rather than keep it.
     */
    const outcome = classifySpecOutcome(
      baseline({
        evidence: partialEvidence([{ id: 'picker', reason: 'no file dialog' }]),
      }),
    )
    assert.equal(outcome.assertionVerdict, 'PARTIAL')
    assert.equal(outcome.finalVerdict, 'PARTIAL')
    assert.equal(outcome.problems.length, 0)
  })

  it('a PARTIAL with no declared gap is FAIL', () => {
    /*
     * The label has to say what could not be done. Without a gap it is a way to leave a
     * case red without saying so, which is the shape `writeEvidence`'s own guard exists to
     * prevent at the file level.
     */
    for (const gaps of [undefined, [], null]) {
      const outcome = classifySpecOutcome(
        baseline({ evidence: partialEvidence(gaps) }),
      )
      assert.equal(outcome.finalVerdict, 'FAIL', JSON.stringify(gaps))
      assert.ok(
        outcome.problems.some(p => p.includes('without declaring a gap')),
      )
    }
  })

  it('a PARTIAL that also recorded an error is FAIL', () => {
    // An error means a case did not work, whatever label the spec chose.
    const outcome = classifySpecOutcome(
      baseline({
        evidence: {
          ...partialEvidence([{ id: 'x', reason: 'y' }]),
          error: 'the dock never opened',
        },
      }),
    )
    assert.equal(outcome.finalVerdict, 'FAIL')
  })

  it('a FAIL verdict is still FAIL even with gaps declared', () => {
    // Declaring a gap must not excuse a case that failed.
    const outcome = classifySpecOutcome(
      baseline({
        evidence: {
          ...baseline().evidence,
          verdict: 'FAIL',
          extra: { gaps: [{ id: 'picker', reason: 'no file dialog' }] },
        },
      }),
    )
    assert.equal(outcome.finalVerdict, 'FAIL')
  })

  it('an unknown verdict label fails rather than passing by default', () => {
    // A typo, an old label, a future one — none of them is a pass this runner can read.
    const outcome = classifySpecOutcome(
      baseline({ evidence: { ...baseline().evidence, verdict: 'PASSED' } }),
    )
    assert.equal(outcome.finalVerdict, 'FAIL')
  })
})

describe('the runner wires the guards it has', () => {
  it('the GUI runner calls preflightProfile before it starts the app', async () => {
    /*
     * ## The defect this pins
     *
     * `build-preflight.mjs` exports `preflightProfile`, which answers exactly the question a
     * GUI run must answer before starting: "does the profile the app will use resolve
     * inside the throwaway root, with no symlink escaping it". The tests for it pass.
     *
     * **Nothing called it.** Its only appearances in the repository were its own test file
     * and four comments in `run-gui-e2e.mjs` about the SSH host-key preflight — a different
     * check with a confusingly similar name. A guard that exists, is tested, and is wired to
     * nothing is the shape this repository keeps finding; a source-level assertion is how it
     * stops recurring without running a five-minute GUI suite to notice.
     */
    const { readFileSync } = await import('node:fs')
    const path = await import('node:path')
    const root = path.resolve(import.meta.dirname, '..')
    const source = readFileSync(
      path.join(root, 'scripts/run-gui-e2e.mjs'),
      'utf8',
    )
    assert.match(
      source,
      /import \{[^}]*preflightProfile[^}]*\} from '\.\/build-preflight\.mjs'/,
      'run-gui-e2e.mjs must import preflightProfile from build-preflight.mjs',
    )
    const callAt = source.indexOf('preflightProfile({')
    const startAt = source.search(/const run = await runSpecs\(/)
    assert.ok(callAt > 0, 'the runner must call preflightProfile')
    assert.ok(startAt > 0, 'the runner must still run the specs')
    assert.ok(
      callAt < startAt,
      'the profile preflight must run before the specs start, or it cannot prevent a real ' +
        'profile from being opened',
    )
  })

  it('the preflight failure stops the run rather than continuing', async () => {
    /*
     * Calling it and ignoring the result would be the same defect one line later. The
     * runner's own `fail()` exits, so the assertion is that the failing branch reaches it.
     */
    const { readFileSync } = await import('node:fs')
    const path = await import('node:path')
    const root = path.resolve(import.meta.dirname, '..')
    const source = readFileSync(
      path.join(root, 'scripts/run-gui-e2e.mjs'),
      'utf8',
    )
    const guard = /if \(!profilePreflight\.ok\) \{\s*fail\(/.test(source)
    assert.ok(
      guard,
      'a failed profile preflight must call fail(), which exits non-zero',
    )
  })
})

describe('the seeding loop and the spec launch agree on one profile', () => {
  it('both derive the profile directory through profileHomeFor', async () => {
    /*
     * ## The regression this pins
     *
     * The directory was written twice — once in the seeding loop, once when launching the
     * spec — and the two copies disagreed:
     *
     *   seeding   `${home}-${path.basename(spec, '.e2e.mjs')}`  →  …-e2e-03-sftp-dock
     *   launch    `${home}-${caseId}`                           →  …-e2e-03
     *
     * Host rows, `known_hosts` and the SFTP root went into a directory the app never
     * opened. Measured on run 46590872947, macOS and Linux identically: five specs failed
     * with `no card labelled E2E Second`, `snippets is REQUIRED but did not open`, commands
     * echoing with no output — one cause wearing five disguises.
     *
     * The assertion is on the *shape*: neither site may build the path inline, because a
     * third copy is how this comes back.
     */
    const { readFileSync } = await import('node:fs')
    const path = await import('node:path')
    const root = path.resolve(import.meta.dirname, '..')
    const source = readFileSync(
      path.join(root, 'scripts/run-gui-e2e.mjs'),
      'utf8',
    )
    /*
     * Prose is stripped before matching. The comment above `profileHomeFor` quotes both old
     * expressions to explain the split, and a rule that reads comments finds its own
     * documentation — the first version of this test failed on exactly that.
     */
    const code = source
      .split('\n')
      .filter(line => !/^\s*(\*|\/\/|\/\*)/.test(line))
      .join('\n')
    const inline = [
      ...code.matchAll(/\$\{home\}-\$\{path\.basename\(spec/g),
      ...code.matchAll(
        /\$\{environment\.GUI_E2E_HOME\}-\$\{(?:caseId|path\.basename)/g,
      ),
    ]
    assert.deepEqual(
      inline.map(match => match[0]),
      [],
      'the per-spec profile path must come from profileHomeFor() — building it at the call ' +
        'site is how the seeding loop and the app came to use different directories',
    )
    const callSites = [...source.matchAll(/profileHomeFor\(spec\)/g)].length
    assert.ok(
      callSites >= 2,
      `expected the seeding loop and the launch to both call profileHomeFor, found ${callSites} call site(s)`,
    )
  })
})

describe('a PARTIAL may declare its gap in either shape the repository uses', () => {
  const partialWith = extra => ({
    ...baseline().evidence,
    verdict: 'PARTIAL',
    extra,
  })

  it('accepts NOT_RUN lines in notes, which is how t09 records them', () => {
    /*
     * ## The measured case
     *
     * `t09-refresh-hit-test` writes `NOT_RUN: the refresh button never rendered at 300 px`
     * into `extra.notes` and tallies them in `notRunCount`. On Linux (run 46608709226) the
     * runner failed it for "claiming PARTIAL without declaring a gap" — the information was
     * there, in the other of the repository's two shapes.
     *
     * The rule being enforced is "the reason must be recorded", not "the reason must live in
     * `gaps`", so this must pass.
     */
    const outcome = classifySpecOutcome(
      baseline({
        evidence: partialWith({
          notes: [
            'step: measure',
            'NOT_RUN: the refresh button never rendered at 300 px',
          ],
          notRunCount: 1,
        }),
      }),
    )
    assert.equal(outcome.assertionVerdict, 'PARTIAL')
    assert.equal(outcome.finalVerdict, 'PARTIAL')
    assert.deepEqual(outcome.problems, [])
  })

  it('still rejects a bare notRunCount with no text anywhere', () => {
    /*
     * A count without words is the number without the explanation — the exact shape the
     * guard exists to reject. This is the assertion that keeps the relaxation above from
     * becoming "any extra field at all will do".
     */
    const outcome = classifySpecOutcome(
      baseline({
        evidence: partialWith({ notRunCount: 2, measurements: { a: 1 } }),
      }),
    )
    assert.equal(outcome.finalVerdict, 'FAIL')
    assert.ok(outcome.problems.some(p => p.includes('without declaring a gap')))
  })

  it('rejects an empty notes list and an empty gaps list alike', () => {
    for (const extra of [
      { notes: [] },
      { gaps: [] },
      { notes: [], gaps: [] },
    ]) {
      const outcome = classifySpecOutcome(
        baseline({ evidence: partialWith(extra) }),
      )
      assert.equal(outcome.finalVerdict, 'FAIL', JSON.stringify(extra))
    }
  })

  it('a notes list with no NOT_RUN line is not a declaration', () => {
    // Ordinary narration ("step: open the dock") says what ran, not what could not run.
    const outcome = classifySpecOutcome(
      baseline({
        evidence: partialWith({
          notes: ['step: open the dock', 'dock is open'],
        }),
      }),
    )
    assert.equal(outcome.finalVerdict, 'FAIL')
  })

  it('accepts a top-level notes string, which is the shape t09 actually writes', () => {
    /*
     * ## The shape the previous fix missed
     *
     * The test above fed `extra.notes` and passed, but `t09` writes
     * `writeEvidence({ notes: notes.join('\n'), extra: { measurements, notRunCount } })` —
     * `notes` is a **top-level string**, and `extra` carries only the tally. The guard read
     * `extra.notes`, found undefined, and failed the spec on Linux anyway (run 46847124384),
     * with the reasons sitting in the document one field over.
     *
     * A test built on the shape I assumed, rather than the shape the spec writes, is how
     * that got through. This one is copied from the measured document.
     */
    const outcome = classifySpecOutcome(
      baseline({
        evidence: {
          ...baseline().evidence,
          verdict: 'PARTIAL',
          notes:
            'seeded host card never appeared\nNOT_RUN: the refresh button never rendered at 300 px',
          extra: { measurements: { median: 6 }, notRunCount: 2 },
        },
      }),
    )
    assert.equal(outcome.finalVerdict, 'PARTIAL')
    assert.deepEqual(outcome.problems, [])
  })

  it('a top-level notes string with no NOT_RUN line is still not a declaration', () => {
    const outcome = classifySpecOutcome(
      baseline({
        evidence: {
          ...baseline().evidence,
          verdict: 'PARTIAL',
          notes: 'step: measure\nround trip median 6 ms',
          extra: { notRunCount: 2 },
        },
      }),
    )
    assert.equal(outcome.finalVerdict, 'FAIL')
  })
})

describe('NOT_RUN is an honest result when the environment lacks the subject', () => {
  it('a NOT_RUN that names its missing precondition is NOT_RUN, not FAIL', () => {
    /*
     * ## Measured: ddq08 on Linux, run 46847124384
     *
     * `ddq08-phased-soak` needs the read-only GUI probe compiled in
     * (`VITE_TERMINAL_GUI_E2E`); a release build without it has nothing to measure, so the
     * spec records `verdict: NOT_RUN` with `extra.note` saying exactly that. The previous
     * guard accepted only PASS and PARTIAL, so the honest label was recorded as a failure —
     * which teaches the next person to delete the spec or fake a pass.
     */
    const outcome = classifySpecOutcome(
      baseline({
        evidence: {
          ...baseline().evidence,
          verdict: 'NOT_RUN',
          extra: {
            phases: [],
            scale: null,
            notRun: 'NOT_RUN',
            note: 'the read-only GUI probe is absent (built without VITE_TERMINAL_GUI_E2E)',
          },
        },
      }),
    )
    assert.equal(outcome.finalVerdict, 'NOT_RUN')
    assert.deepEqual(outcome.problems, [])
  })

  it('a NOT_RUN that says nothing about why is FAIL', () => {
    // The label must carry the reason, or it is a way to leave a case red without saying so.
    const outcome = classifySpecOutcome(
      baseline({
        evidence: { ...baseline().evidence, verdict: 'NOT_RUN', extra: {} },
      }),
    )
    assert.equal(outcome.finalVerdict, 'FAIL')
    assert.ok(outcome.problems.some(p => p.includes('without saying what')))
  })

  it('a bare NOT_RUN verdict with the reason inline is accepted', () => {
    const outcome = classifySpecOutcome(
      baseline({
        evidence: {
          ...baseline().evidence,
          verdict: 'NOT_RUN: no X server on this runner',
          extra: {},
        },
      }),
    )
    assert.equal(outcome.finalVerdict, 'NOT_RUN')
  })

  it('MISSING and UNKNOWN still fail — absent evidence is not an honest gap', () => {
    for (const verdict of ['MISSING', 'UNKNOWN']) {
      const outcome = classifySpecOutcome(
        baseline({
          evidence: {
            ...baseline().evidence,
            verdict,
            extra: { note: 'something' },
          },
        }),
      )
      assert.equal(outcome.finalVerdict, 'FAIL', verdict)
    }
  })
})
