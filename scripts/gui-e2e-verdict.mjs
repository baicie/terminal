/**
 * How one spec invocation is allowed to become a green result.
 *
 * ## The defect this replaces
 *
 * `runSpecs` had exactly one rule: if wdio exited non-zero but the spec's evidence
 * file said `verdict: PASS` with `error: null`, the failure was forgiven. It existed
 * for a real reason — `rc-task04-restore` kills the app process on purpose, so wdio's
 * own `DELETE /session/<id>` afterwards gets `ECONNREFUSED`, and the runner recorded
 * `FAILED` for a case whose every assertion passed.
 *
 * But "the evidence says PASS" is a claim, not an observation, and the rule accepted
 * it without checking any of the things that make it a claim about *this* run:
 *
 *   • the evidence path is fixed and survives between runs, so a spec that crashed
 *     before writing anything is read as the previous run's PASS;
 *   • nothing compared the file's identity with the invocation that just ran;
 *   • nothing counted cases, so a spec that executed three of four tests and wrote
 *     PASS looked identical to one that executed all four;
 *   • nothing looked at *how* the process ended — `process.exit(1)`, a signal and a
 *     timeout all arrive as "status !== 0";
 *   • nothing checked that the spec was allowed to replace the process at all.
 *
 * ## The three dimensions
 *
 * They are separated because they fail for different reasons and a reader needs to
 * know which one went wrong:
 *
 *   assertionVerdict  what the spec's own evidence says, **after** it is proven to be
 *                     this invocation's evidence;
 *   processVerdict    how the OS saw the run end — clean, non-zero, signalled, timed
 *                     out, or never spawned;
 *   lifecycleVerdict  whether a process replacement was declared, actually observed,
 *                     and confined to the old session's teardown.
 *
 * `finalVerdict` is derived from those three and never from any one of them alone.
 *
 * ## What this module is not
 *
 * It runs nothing and reads no files: the runner gathers the inputs and passes them
 * in. That is what lets every contract below be tested against literal input instead
 * of by running a GUI suite once per negative case.
 */

/** How the process ended, in the only states the OS distinguishes. */
const HARD_PROCESS_FAILURES = new Set(['SIGNALLED', 'TIMED_OUT', 'SPAWN_ERROR'])

/**
 * Read the constants a spec uses to describe its own contract.
 *
 * ## Why the source text and not the module
 *
 * `import(spec)` would execute the spec, whose top-level code starts a WebDriver
 * session. The declaration is a literal, so reading the text is both sufficient and
 * safe.
 *
 * A spec that does not declare `EXPECTED_CASES` is not failed for it — the older
 * specs predate the rule — but case accounting then reports `NOT_DECLARED` rather
 * than `MATCH`, so "this was not checked" never reads as "this was checked".
 */
export function readSpecContract(source) {
  const expected = /export\s+const\s+EXPECTED_CASES\s*=\s*(\d+)/.exec(source)
  const restart = /export\s+const\s+ALLOWS_PROCESS_RESTART\s*=\s*true\b/.exec(source)
  return {
    expectedCases: expected === null ? null : Number(expected[1]),
    allowsProcessRestart: restart !== null,
  }
}

/**
 * Whether a parsed wdio JSON report describes a run that got to the end.
 *
 * The reporter writes the document in one call when the session ends, so `end` only
 * exists when it got there. A worker killed mid-suite leaves either no file or one
 * without it; either way the counts describe a prefix, not the spec.
 */
export function reportCompleted(report) {
  if (report === null || typeof report !== 'object') return false
  if (typeof report.end !== 'string' || report.end === '') return false
  if (report.state === null || typeof report.state !== 'object') return false
  return Number.isInteger(report.state.passed)
}

/** The counts a completed report carries, or `null` when it did not complete. */
export function reportCounts(report) {
  if (!reportCompleted(report)) return null
  const { passed, failed, skipped } = report.state
  return {
    passed: Number(passed ?? 0),
    failed: Number(failed ?? 0),
    skipped: Number(skipped ?? 0),
  }
}

/**
 * Normalise a case ledger (`e2e/gui/fixtures/case-ledger.mjs`) into the same shape.
 *
 * `null` when nothing was recorded; the counts otherwise. The distinction matters: a
 * ledger with no entries is "the spec started and no case finished", while no ledger at
 * all is "nothing is known".
 */
export function ledgerCounts(ledger) {
  if (ledger === null || ledger === undefined) return null
  if (
    !Number.isInteger(ledger.passed) ||
    !Number.isInteger(ledger.failed) ||
    !Number.isInteger(ledger.skipped)
  ) {
    return null
  }
  return { passed: ledger.passed, failed: ledger.failed, skipped: ledger.skipped }
}

/**
 * Decide one spec invocation's result.
 *
 * Every input is something the runner observed. Nothing is inferred from a message a
 * spec wrote about itself.
 *
 * ## Why the problems are grouped
 *
 * Because they gate different things. A case-count mismatch is a reason the teardown
 * exception cannot apply (the case did not run whole) but it is not, on its own, a
 * reason a *clean* run is red — the spec's own assertions may have passed and the
 * mismatch is the reporter's arithmetic. Grouping keeps those two rulings separate
 * instead of collapsing them into one boolean that has to mean both.
 */
export function classifySpecOutcome({
  specId,
  invocation,
  contract,
  process: proc,
  evidence,
  report,
  ledger,
}) {
  /** Problems with the spec's own claim of success. */
  const assertionProblems = []
  /** Problems with knowing the evidence describes this invocation at all. */
  const identityProblems = []
  /** Problems with the case counts. */
  const caseProblems = []
  /** Problems with the process replacement contract. */
  const lifecycleProblems = []

  // --- processVerdict: how the OS saw it end --------------------------------
  /*
   * `spawnError` is a string when a caller has one; `error` is the object
   * `runCommand` returns (`{ message, code, errno, syscall, path }`). Both mean the
   * same thing — the runner never got a process — and reading only one of them made a
   * spawn failure report as `NONZERO`, which is the shape a failing test has.
   */
  const spawnError =
    typeof proc?.spawnError === 'string'
      ? proc.spawnError
      : typeof proc?.error?.message === 'string'
        ? proc.error.message
        : null
  let processVerdict = 'CLEAN'
  if (spawnError) {
    processVerdict = 'SPAWN_ERROR'
  } else if (proc?.timedOut) {
    processVerdict = 'TIMED_OUT'
  } else if (proc?.signal) {
    processVerdict = 'SIGNALLED'
  } else if (proc?.status !== 0) {
    processVerdict = 'NONZERO'
  }

  // --- evidence identity: is this file this invocation's? --------------------
  let assertionVerdict = 'MISSING'
  /*
   * How the spec's own verdict is classified. Defined out here because the final ruling
   * needs them too: the block below decides whether the evidence is trustworthy, not
   * whether an honest `PARTIAL` or `NOT_RUN` is a failure.
   */
  const PASSING = new Set(['PASS', 'OK', 'SUCCESS'])
  let declaredPartial = false
  let declaredNotRun = false
  if (evidence === null || typeof evidence !== 'object') {
    identityProblems.push('the spec wrote no evidence file, so nothing about it can be read')
  } else if (evidence.runId !== invocation.runId) {
    /*
     * A fixed evidence path means the previous run's file is still there when this
     * one crashes before writing. Reading it reports the *old* result as this run's,
     * which is the failure a green suite is least likely to notice.
     */
    identityProblems.push(
      `the evidence belongs to run ${JSON.stringify(evidence.runId)}, ` +
        `not ${JSON.stringify(invocation.runId)}`,
    )
  } else if (evidence.invocationId !== invocation.invocationId) {
    identityProblems.push(
      `the evidence belongs to invocation ${JSON.stringify(evidence.invocationId)}, ` +
        `not ${JSON.stringify(invocation.invocationId)}`,
    )
  } else if (
    typeof evidence.recordedAt === 'string' &&
    evidence.recordedAt < invocation.startedAt
  ) {
    identityProblems.push(
      `the evidence was recorded at ${evidence.recordedAt}, ` +
        `before this invocation started at ${invocation.startedAt}`,
    )
  } else {
    assertionVerdict = String(evidence.verdict ?? 'UNKNOWN')
    if (evidence.error !== null && evidence.error !== undefined) {
      assertionProblems.push(`the spec recorded an error: ${String(evidence.error).slice(0, 400)}`)
    }
    /*
     * ## PARTIAL is a result, not a failure
     *
     * Every spec in this suite declares its gaps in `extra.gaps` and writes `PARTIAL` when
     * one of them applied — "the OS file picker cannot be driven by WebDriver", "no
     * model endpoint in this environment". That label is the repository's way of saying
     * "what ran passed, and here is what could not run", which is the honest shape the
     * task book asks for.
     *
     * The first version of this function failed anything that was not PASS, and a full
     * local run came back with **ten** failures, seven of which were PARTIALs that had
     * always been PARTIAL. That is a regression the new gate introduced: it made an honest
     * declaration indistinguishable from a broken case.
     *
     * What still fails: `FAIL`, and any explicit error — a spec that recorded an error has
     * a case that did not work, whatever label it chose.
     */
    declaredPartial = assertionVerdict === 'PARTIAL'
    /*
     * ## NOT_RUN is an honest result, not a failure
     *
     * A spec that could not exercise anything because the *environment* lacks the thing it
     * needs — `ddq08` needs the read-only GUI probe compiled in (`VITE_TERMINAL_GUI_E2E`),
     * and a release build without it has nothing to measure — must say so rather than
     * invent a pass. Failing that label teaches the next person to delete the spec or to
     * fake a pass, which is strictly worse than an honest gap.
     *
     * It is accepted only as an explicit verdict (`NOT_RUN`, optionally `NOT_RUN: reason`),
     * never as a missing or unparsable one: `MISSING` and `UNKNOWN` still fail, because
     * those say nothing about whether the case ran.
     */
    declaredNotRun = /^NOT_RUN\b/.test(assertionVerdict)
    if (!PASSING.has(assertionVerdict) && !declaredPartial && !declaredNotRun) {
      assertionProblems.push(`the spec's own verdict is ${assertionVerdict}`)
    }
    /*
     * A NOT_RUN must name why, on the same principle as a PARTIAL. `extra.note` is where
     * `ddq08` puts it; the argument shape is accepted too so a spec can pass it positionally.
     */
    if (declaredNotRun) {
      const reason =
        assertionVerdict.slice('NOT_RUN'.length).replace(/^:\s*/, '') ||
        evidence.extra?.note ||
        evidence.extra?.reason ||
        ''
      if (String(reason).trim() === '') {
        assertionProblems.push(
          'the spec reported NOT_RUN without saying what the environment was missing',
        )
      }
    }
    if (declaredPartial) {
      /*
       * A PARTIAL must say *what* it could not do, or the label is a way to leave a case
       * red without saying so.
       *
       * ## Three shapes are accepted, because the repository has three
       *
       * Most specs declare `extra.gaps: [{ id, reason }]`. Some predate that and write
       * `NOT_RUN: …` lines, with `notRunCount` as the tally. And where those lines live
       * differs: `e2e-05` puts them in `extra.notes` (an array), while `t09` calls
       * `writeEvidence({ notes: notes.join('\n') })` — a **top-level string** — leaving
       * only `notRunCount` inside `extra`.
       *
       * The previous version of this guard read only `extra.notes`, so it failed `t09` on
       * Linux (run 46847124384) for a PARTIAL whose reasons were right there in the
       * document, one field over. The rule being enforced is "the reason must be
       * recorded", not "the reason must be in a particular field".
       *
       * What is **not** accepted: a bare `notRunCount` with no text anywhere. That is the
       * number without the explanation, which is the shape this guard exists to reject.
       */
      const gaps = evidence.extra?.gaps
      const structured = Array.isArray(gaps) && gaps.length > 0
      const extraNotes = evidence.extra?.notes
      const topNotes = evidence.notes
      const prose =
        (Array.isArray(extraNotes) &&
          extraNotes.some(note => String(note).includes('NOT_RUN'))) ||
        (typeof topNotes === 'string' && topNotes.includes('NOT_RUN'))
      if (!structured && !prose) {
        assertionProblems.push(
          'the spec claimed PARTIAL without declaring a gap, so the label does not say what ' +
            'could not be done',
        )
      }
    }
  }

  // --- case accounting ------------------------------------------------------
  /*
   * ## Two sources, and why the ledger is the one that survives
   *
   * The wdio JSON report is written in `onRunnerEnd`, which does not run when the session
   * dies. A restart spec kills the session in its teardown *after* every case finished, so
   * its report is 0 bytes while its cases all passed — measured on `rc-task04-restore`.
   *
   * The ledger is appended once per case from `afterTest`, using wdio's own result object,
   * so it survives that death. Where both exist they must agree; where they disagree the
   * run is red, because one of them is describing something that did not happen.
   *
   * Neither present is `NO_REPORT`: the spec executed no case this runner can see, and
   * that is not a pass.
   */
  const fromReport = reportCounts(report)
  const fromLedger = ledgerCounts(ledger)
  /*
   * ## When the two sources disagree, believe the worse one
   *
   * Taking the report (the old `??` order) let a ledger recording a failure be masked by
   * a report claiming a pass — a contradiction resolved in whichever direction was
   * convenient. That is a fail-open, and it was found by a test that asserted the
   * contradiction instead of the counts.
   *
   * The disagreement is itself a problem that fails the run; the counts used for the rest
   * of the decision are the worse of the two, so a later check cannot "confirm" the
   * optimistic reading.
   */
  let counts = fromReport ?? fromLedger
  if (fromReport !== null && fromLedger !== null) {
    const same =
      fromReport.passed === fromLedger.passed &&
      fromReport.failed === fromLedger.failed &&
      fromReport.skipped === fromLedger.skipped
    if (!same) {
      caseProblems.push(
        `the wdio report (${JSON.stringify(fromReport)}) and the case ledger ` +
          `(${JSON.stringify(fromLedger)}) disagree about what ran`,
      )
      counts = {
        passed: Math.min(fromReport.passed, fromLedger.passed),
        failed: Math.max(fromReport.failed, fromLedger.failed),
        skipped: Math.max(fromReport.skipped, fromLedger.skipped),
      }
    }
  }
  let caseVerdict = 'NOT_DECLARED'
  if (counts === null) {
    caseVerdict = 'NO_REPORT'
    caseProblems.push(
      'neither the wdio report nor the case ledger records any executed case, so the ' +
        'counts are unknown',
    )
  } else {
    if (counts.failed > 0) caseProblems.push(`${counts.failed} case(s) failed`)
    if (counts.skipped > 0) {
      /*
       * A skipped case is the shape "executed part of the spec and still went green".
       * Mocha records it as neither passed nor failed, so a runner that only asks "did
       * anything fail" reads it as success.
       */
      caseProblems.push(`${counts.skipped} case(s) were skipped, so the spec did not run whole`)
    }
    if (contract?.expectedCases !== null && contract?.expectedCases !== undefined) {
      const total = counts.passed + counts.failed + counts.skipped
      caseVerdict = total === contract.expectedCases ? 'MATCH' : 'MISMATCH'
      if (caseVerdict === 'MISMATCH') {
        caseProblems.push(
          `the spec declares ${contract.expectedCases} case(s) but ` +
            `${counts.passed} passed / ${counts.failed} failed / ${counts.skipped} skipped`,
        )
      }
    }
  }

  // --- lifecycleVerdict: a declared, observed, confined replacement ----------
  const lifecycle = evidence?.lifecycle ?? null
  let lifecycleVerdict = 'NONE'
  if (contract?.allowsProcessRestart === true) {
    const observed =
      lifecycle !== null &&
      lifecycle.restartRequested === true &&
      lifecycle.oldProcessExited === true &&
      lifecycle.newProcessStarted === true
    lifecycleVerdict = observed ? 'OBSERVED' : 'UNPROVEN'
    if (!observed) {
      lifecycleProblems.push(
        'the spec declares that it replaces the app process, but its evidence does not ' +
          'record the old process exiting and a new one starting',
      )
    }
  } else if (lifecycle !== null) {
    /*
     * Replacing the process without declaring it is not trusted to have been clean:
     * the declaration is what bounds the teardown exception.
     */
    lifecycleVerdict = 'UNDECLARED'
    lifecycleProblems.push(
      'the spec replaced the app process without declaring ALLOWS_PROCESS_RESTART',
    )
  }

  /*
   * `assertionOk` is "the spec's own claim holds", which a declared PARTIAL does as much as
   * a PASS — both mean "what ran, passed, and here is the rest".
   */
  const assertionOk = identityProblems.length === 0 && assertionProblems.length === 0

  // --- finalVerdict ---------------------------------------------------------
  const problems = [
    ...identityProblems,
    ...assertionProblems,
    ...caseProblems,
    ...lifecycleProblems,
  ]
  const reasons = []
  let finalVerdict

  if (HARD_PROCESS_FAILURES.has(processVerdict)) {
    finalVerdict = 'FAIL'
    reasons.push(
      processVerdict === 'SPAWN_ERROR'
        ? `the runner could not start wdio (${spawnError}), which is not a test result`
        : processVerdict === 'TIMED_OUT'
          ? 'the invocation exceeded its deadline and was killed'
          : `wdio was terminated by ${proc.signal}; a killed process is not a passing case`,
    )
  } else if (processVerdict === 'CLEAN') {
    /*
     * A clean exit is necessary but not sufficient.
     *
     * The first version of this branch only asked "did any case fail", and that made a
     * measured shape green: a spec that declares four cases, executes none, and exits 0
     * has `failed: 0` and was recorded as PASS. Mocha reports "nothing ran" and "nothing
     * failed" with the same zero, so a run that did not happen reads as a run that
     * passed.
     *
     * So the case accounting gates this branch too. A declared count that does not match
     * what wdio recorded, a skipped case, or no report at all are failures — the spec
     * did not run whole, or there is no record that it ran at all.
     *
     * `passed > 0` is here for the spec that declares no `EXPECTED_CASES`: without it,
     * such a spec whose suite never reached its first case would still pass on
     * `failed === 0`.
     */
    const accounted =
      counts !== null &&
      counts.failed === 0 &&
      counts.skipped === 0 &&
      counts.passed > 0 &&
      caseVerdict !== 'MISMATCH' &&
      caseVerdict !== 'NO_REPORT'
    /*
     * ## PARTIAL keeps its own name
     *
     * A spec that ran every case it declares, passed all of them, and declared a gap is
     * `PARTIAL` — not `PASS`, because part of what the case is about was not exercised, and
     * not `FAIL`, because nothing that ran went wrong. Flattening it into either label
     * loses the one fact a reader needs.
     *
     * The aggregate stays green for a PARTIAL: the suite's own report already counts gaps
     * separately, and failing the run on them would make every platform unable to pass for
     * reasons that are environmental by design.
     */
    if (!accounted) {
      finalVerdict = 'FAIL'
      if (problems.length === 0) {
        reasons.push('the process exited cleanly but the run cannot be shown to have passed')
      }
    } else if (!assertionOk) {
      finalVerdict = 'FAIL'
    } else {
      finalVerdict =
        assertionVerdict === 'PARTIAL'
          ? 'PARTIAL'
          : declaredNotRun
            ? 'NOT_RUN'
            : 'PASS'
    }
  } else {
    /*
     * Non-zero. There is exactly one reading under which this is not a failure: a spec
     * that declared the process replacement, was observed making it, executed every case
     * it declares, failed none of them, and still took the app out from under wdio's
     * teardown. Anything else keeps the run red.
     */
    const teardownOnly =
      contract?.allowsProcessRestart === true &&
      lifecycleVerdict === 'OBSERVED' &&
      assertionOk &&
      counts !== null &&
      counts.failed === 0 &&
      counts.skipped === 0 &&
      caseVerdict !== 'MISMATCH' &&
      caseVerdict !== 'NO_REPORT'
    if (teardownOnly) {
      finalVerdict = 'EXPECTED_TEARDOWN'
      reasons.push(
        "the case passed and only wdio's teardown failed: the app it was attached to was " +
          'replaced by the case itself, which it declared and this run observed',
      )
    } else {
      finalVerdict = 'FAIL'
      reasons.push(
        'wdio exited non-zero and the teardown exception does not apply' +
          (problems.length > 0 ? ` — ${problems[0]}` : ''),
      )
    }
  }

  return {
    specId,
    runId: invocation.runId,
    invocationId: invocation.invocationId,
    assertionVerdict,
    processVerdict,
    lifecycleVerdict,
    caseVerdict,
    cases: counts,
    expectedCases: contract?.expectedCases ?? null,
    finalVerdict,
    reasons,
    problems,
  }
}
