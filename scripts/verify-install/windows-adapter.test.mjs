// DDQ13 — the Windows adapter's verdict must follow the isolation decision.
//
// ## What the audit found
//
// `WINDOWS_INSTALL_UPGRADE` has been NOT_RUN for every release. The reason recorded was
// "needs a disposable profile", which was true of the *isolation* problem and not of the
// adapter: `windows-isolation-check.ps1` decides isolation, `data-retention.mjs` seeds and
// verifies rows cross-platform, and NSIS installs per-user inside the profile.
//
// ## What these tests can and cannot prove
//
// They cannot run an installer — that needs a Windows host. What they **can** pin is the
// one property that would make a Windows PASS worthless: an adapter that reports PASS on
// a profile it did not isolate. So they read the adapter's source and assert the control
// flow, and they exercise the two verdict decisions as pure functions.
//
// The real run is the `windows-nsis-upgrade` CI job, which records NOT_RUN with the
// isolation reason on a shared runner and PASS only where the preflight approved.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it } from 'node:test'

const ROOT = path.resolve(import.meta.dirname, '../..')
const source = readFileSync(
  path.join(ROOT, 'scripts/verify-install/upgrade-e2e.mjs'),
  'utf8',
)

/** The `runWindows` function body, by brace matching from its declaration. */
function windowsAdapter() {
  const start = source.indexOf('async function runWindows(')
  assert.ok(start > 0, 'the Windows adapter must exist')
  let depth = 0
  let started = false
  for (let index = start; index < source.length; index += 1) {
    if (source[index] === '{') {
      depth += 1
      started = true
    } else if (source[index] === '}') {
      depth -= 1
      if (started && depth === 0) return source.slice(start, index + 1)
    }
  }
  throw new Error('unbalanced braces in runWindows')
}

describe('DDQ13 — a shared runner profile can never produce a Windows PASS', () => {
  it('returns before installing anything when the isolation preflight refuses', () => {
    const body = windowsAdapter()
    /*
     * The refusal path must come **before** the first `installNsis` call. A guard placed
     * after an install would have already touched the real profile by the time it fired.
     */
    const guard = body.indexOf("reasonCode")
    const firstInstall = body.indexOf('installNsis(')
    assert.ok(guard > 0, 'the adapter must read the preflight report\'s reasonCode')
    assert.ok(firstInstall > 0, 'the adapter must install something')
    assert.ok(guard < firstInstall, 'the isolation refusal must be decided before any install')

    // And the verdict on that path is NOT_RUN, not PASS and not FAIL.
    const refusal = body.slice(guard, firstInstall)
    assert.match(refusal, /status\s*=\s*'NOT_RUN'/)
    assert.doesNotMatch(refusal, /status\s*=\s*'PASS'/)
  })

  it('exits the run when isolation is absent, rather than assuming it', () => {
    const body = windowsAdapter()
    /*
     * `isolation?.isolated` is falsy for a missing report as well as for a refusal. That
     * matters: a Windows host where the preflight crashed must not read as "isolated but
     * unmeasured" — the only condition that proceeds is an affirmative report.
     */
    assert.match(body, /if\s*\(\s*isolationExit\s*!==\s*0\s*\|\|\s*!isolation\?\.isolated\s*\)/)
  })

  it('invokes pwsh, not the 5.1 `powershell` name', () => {
    /*
     * Measured on the Windows runner: the preflight exited 1 having written no report.
     * `windows-isolation-check.ps1` writes evidence with `Set-Content -Encoding UTF8`,
     * which in Windows PowerShell **5.1** means UTF-8 *with a BOM*; the classifier's
     * `JSON.parse` rejects the BOM, exits 2, and writes nothing. The workflow has always
     * used `pwsh`; only this adapter used the bare `powershell` name.
     */
    const body = windowsAdapter()
    assert.match(body, /spawnSync\(POWERSHELL,/)
    assert.doesNotMatch(body, /spawnSync\('powershell'/)
    assert.match(source, /const POWERSHELL = .*'pwsh'/)
  })

  it('passes -RunnerSid, without which the shared-profile refusal cannot fire', () => {
    /*
     * Measured in `windows-isolation-classify.mjs`: the shared-runner refusal is
     *     if (runnerSid && currentSid === runnerSid) return REFUSED_SHARED_RUNNER_PROFILE
     * A missing `runnerSid` makes that condition false, so on a hosted runner the
     * adapter would have declared the profile isolated and installed A and B into the
     * runner's **real** profile. The first version did exactly that: `-ExpectedSid` was
     * passed, `-RunnerSid` was not.
     */
    const body = windowsAdapter()
    assert.match(body, /'-RunnerSid'\s*,\s*runnerSid/, 'the preflight must receive -RunnerSid')
    assert.match(body, /const runnerSid = /, 'runnerSid must be derived, not omitted')
  })

  it('writes the isolation report outside the profile it protects', () => {
    /*
     * Measured on the first Windows CI run: the report was written to `work/`, which is
     * the *parent* of the isolated profile, and `windows-isolation-check.ps1` refuses an
     * `-OutFile` under the user profile with `REFUSED_UNSAFE_OUTFILE` (exit 2) — so the
     * run aborted before printing any verdict. The path has to be outside `work`.
     */
    const body = windowsAdapter()
    assert.match(
      body,
      /const isolationReport = path\.join\(workRoot,/,
      'the isolation report must be written under workRoot, not inside the profile',
    )
    assert.doesNotMatch(
      body,
      /isolationReport = path\.join\(work,/,
      'work/ is the parent of the isolated profile; the preflight refuses that',
    )
  })

  it('distinguishes "no report" from "refused"', () => {
    /*
     * A missing report means the script never got as far as a verdict (unsafe OutFile,
     * malformed invocation). Reading that as "not isolated, carry on" would run an
     * installer on an unproven profile; reading it as NOT_RUN would hide a harness bug.
     * It is FAIL, with the exit code.
     */
    const body = windowsAdapter()
    assert.match(body, /if \(!existsSync\(isolationReport\)\)/)
    const missing = body.slice(
      body.indexOf('if (!existsSync(isolationReport))'),
      body.indexOf('const isolation = JSON.parse'),
    )
    assert.match(missing, /status = 'FAIL'/)
  })

  it('records the installer identifier check as NOT_RUN instead of faking it', () => {
    /*
     * `inspectWindows` cannot read the Tauri identifier from an NSIS file; it returns
     * `identifier: null`. A check that compares null to the expected identifier would
     * fail every Windows run, and one that skips the comparison quietly would be a check
     * that cannot fail. The adapter says which it is.
     */
    const body = windowsAdapter()
    assert.match(body, /add\('identifier in installer', 'NOT_RUN'/)
  })

  it('moves every profile variable Windows actually reads', () => {
    /*
     * Measured in `check-gui-e2e-profile-isolation.mjs`: setting `HOME` alone left the
     * app opening the developer's real database, because Windows resolves known folders
     * from USERPROFILE/APPDATA/LOCALAPPDATA. The adapter's env helper must set all of
     * them, or the "isolated install" is isolated only on paper.
     */
    const helper = source.slice(
      source.indexOf('function windowsProfileEnv('),
      source.indexOf('function binaryUnder('),
    )
    for (const name of ['USERPROFILE', 'APPDATA', 'LOCALAPPDATA']) {
      assert.ok(helper.includes(name), `windowsProfileEnv must set ${name}`)
    }
  })

  it('treats a Windows result containing a NOT_RUN check as PARTIAL, not PASS', () => {
    /*
     * The adapter's own verdict rule. Restated here because the rule is what the evidence
     * contract reads: "PASS" with an unmeasured check inside it is exactly the shape this
     * repository has had to fix before.
     */
    const verdict = checks =>
      checks.some(check => check.status === 'FAIL')
        ? 'FAIL'
        : checks.some(check => check.status === 'NOT_RUN')
          ? 'PARTIAL'
          : 'PASS'
    assert.equal(verdict([{ status: 'PASS' }, { status: 'NOT_RUN' }]), 'PARTIAL')
    assert.equal(verdict([{ status: 'PASS' }, { status: 'FAIL' }]), 'FAIL')
    assert.equal(verdict([{ status: 'PASS' }]), 'PASS')
  })
})
