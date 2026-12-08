/**
 * Evidence capture for native GUI E2E.
 *
 * The task requires every case to record platform, SHA, binary hash, timings,
 * CSS and pixel size, DPR, a screenshot, the xterm cols/rows, session lifecycle
 * events and a verdict. A screenshot alone is not evidence of anything.
 *
 * Two rules are enforced here rather than left to each spec:
 *   • a screenshot is written even when the case failed (pass `verdict: 'FAIL'`
 *     and the error text);
 *   • nothing that could carry a credential reaches disk — see `redact`.
 */
import { execFileSync } from 'node:child_process'
import { appBinaryPath } from '../../../scripts/gui-e2e-platform.mjs'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'

// fixtures/ lives at e2e/gui/fixtures, so the repository root is three up.
const ROOT = path.resolve(import.meta.dirname, '../../..')
const ARTIFACTS = path.join(ROOT, 'e2e/gui/artifacts')

export function binaryPath() {
  return process.env.GUI_E2E_BINARY ?? appBinaryPath(ROOT)
}

/** Strip anything that looks like a secret before it can be written to disk. */
export function redact(text) {
  return (
    String(text)
      .replace(
        /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
        '[redacted private key]',
      )
      .replace(
        /\b(sk|pk|ghp|gho|github_pat)_[A-Za-z0-9_]{16,}\b/g,
        '[redacted token]',
      )
      .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[redacted token]')
      .replace(
        /\bAuthorization\s*:\s*(?:Bearer\s+)?[^\s,;]+/gi,
        'Authorization=[redacted]',
      )
      .replace(/\bBearer\s+[A-Za-z0-9._-]{20,}/g, 'Bearer [redacted]')
      .replace(
        /(password|passphrase|secret|token)\s*[:=]\s*\S+/gi,
        '$1=[redacted]',
      )
      /*
       * The developer's own account, in the two shapes it reaches evidence.
       *
       * Measured in e2e-05's notes: the PTY echoes the shell prompt, which carries
       * `user@machine`; and Rust-side paths under `/Users/<name>/…` appear in startup
       * traces. Neither is a credential, but a public repository is not the place to
       * publish who ran the suite on which laptop.
       *
       * Anchored to those shapes on purpose: `@` alone is far too common (mail
       * addresses in prose, `user@host` arguments that are product data) to rewrite
       * globally, and a rule that mangled ordinary text would make the evidence
       * unreadable for the reader it exists for.
       */
      .replace(
        // The host part must NOT look like a domain: a prompt's host is a machine name
        // (`macbook-pro`, `RUNNER~1`), while an address has a dot-suffixed TLD. Requiring
        // "no dot after the first segment" keeps `dev@example.com` intact.
        // The left boundary is "start, whitespace, or a JSON/quote delimiter": notes
        // carry PTY output inside an escaped JSON string, where the prompt is preceded
        // by `\"` rather than a space (measured — the first version of this rule missed
        // it for exactly that reason).
        // The boundary set includes `\\` as well: multi-line PTY output reaches the record
        // with literal `\n` sequences, so the prompt after a newline is preceded by a
        // backslash, not whitespace. Both shapes were measured; the first rule missed the
        // second and left one running prompt in e2e-01's measurements.
        /(^|[\s"':=\\])([A-Za-z0-9._-]+)@([A-Za-z0-9-]+)(?=\s)/g,
        '$1[user]@[host]',
      )
      .replace(/\/Users\/[A-Za-z0-9._-]+\//g, '/Users/[user]/')
      .replace(/\/home\/[A-Za-z0-9._-]+\//g, '/home/[user]/')
      .replace(/C:\\Users\\[A-Za-z0-9._-]+\\/gi, 'C:\\Users\\[user]\\')
  )
}

function git(args) {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim()
  } catch {
    return 'unknown'
  }
}

export function platformInfo() {
  return {
    platform: process.platform,
    release: os.release(),
    arch: process.arch,
    node: process.version,
    // `os.version()` is available on modern Node; fall back when it is not.
    osVersion: typeof os.version === 'function' ? os.version() : 'unknown',
  }
}

/**
 * What the evidence is evidence *of*.
 *
 * ## Why `dirty` excludes the evidence directory
 *
 * It used to be `git(['status', '--porcelain']).length > 0`, over the whole tree. The
 * files under `e2e/gui/artifacts/e2e-0X/` are **tracked** (they are the committed
 * evidence), and every spec run overwrites its own — so the moment a spec wrote its
 * JSON, the tree was dirty and the flag said `true`.
 *
 * Measured on the merged evidence for `main@486ca6e`: **all ten case files reported
 * `dirty: true`**, on three platforms, on a clean CI checkout. A field that is always
 * true describes nothing, and a reader who checks it learns only that the spec wrote
 * its own output.
 *
 * What the field is *for* is "can this binary be rebuilt from the recorded SHA". The
 * evidence files are not part of that build, so they are excluded. Everything else —
 * a modified source file, an untracked script — still counts, because that genuinely
 * makes the recorded SHA insufficient.
 *
 * `--porcelain` paths are NUL-free and one per line, so matching the artifacts prefix
 * on the path portion is enough; the two-character status prefix is skipped.
 */
/**
 * Which porcelain lines represent a change that matters for reproducibility.
 *
 * Exported so the rule is testable against literal input rather than by grepping this
 * file's source. The evidence directory is excluded because those files are tracked,
 * rewritten by every run, and are not part of the build the SHA names.
 */
export function dirtySourceLines(porcelain) {
  if (porcelain === 'unknown') {
    // `git` failed. Evidence that cannot name its source is not evidence of a
    // rebuildable build, so this is reported as dirty rather than clean.
    return ['?? git-unavailable']
  }
  return (
    porcelain
      .split('\n')
      .map(line => line.trimEnd())
      .filter(Boolean)
      /*
       * `XY <path>` — two status columns, one space, then the path.
       *
       * `slice(3)` assumed exactly that shape and was off by one for a **staged** change:
       * `git status --porcelain` prints `M ` (status, space) for a staged modification and
       * ` M` (space, status) for an unstaged one, so the same file appears as
       * `M e2e/gui/artifacts/...` in one case and ` M e2e/gui/artifacts/...` in the other.
       * With `slice(3)` the first kept its path intact minus one character and stopped
       * matching the prefix, so a run that merely had staged evidence reported
       * `dirty: true` — a flag that says nothing about reproducibility.
       *
       * Matching on "the part of the line that looks like a path" removes the assumption:
       * status columns are never a path, and the rest is.
       */
      .filter(line => {
        /*
         * Find the path rather than assuming where it starts.
         *
         * Measured shapes from `git status --porcelain`:
         *
         *   ` M e2e/…`   unstaged modification  (space, status, space, path)
         *   `M  e2e/…`   staged modification    (status, space, space, path)
         *   `M e2e/…`    staged, other column empty — one space, then the path
         *   `?? e2e/…`   untracked             (status, status, space, path)
         *
         * A fixed `slice(3)` is right for two of those and wrong for the other two, which
         * is how a run whose only change was staged evidence came out `dirty: true`. The
         * status prefix never contains `/`, so the path is the substring that does.
         */
        // Skip the two status columns, then any spaces. Slicing by 2 (not 3) is what the
        // four measured shapes have in common.
        const path = line.slice(2).trimStart()
        return !path.startsWith('e2e/gui/artifacts')
      })
  )
}

export function sourceInfo() {
  return {
    sha: git(['rev-parse', 'HEAD']),
    branch: git(['rev-parse', '--abbrev-ref', 'HEAD']),
    dirty: dirtySourceLines(git(['status', '--porcelain'])).length > 0,
  }
}

export function binaryInfo() {
  const file = binaryPath()
  try {
    const bytes = readFileSync(file)
    return {
      path: path.relative(ROOT, file),
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.length,
    }
  } catch {
    return { path: path.relative(ROOT, file), missing: true }
  }
}

/**
 * The candidate identity the runner handed this invocation.
 *
 * A spec must never infer these from the local Git checkout: the runner already
 * knows which candidate it built and which invocation is running. Missing values
 * (a hand-run spec) make identity incomplete, which the report treats as NOT_RUN.
 */
export function invocationIdentity() {
  return {
    kind: 'gui-e2e-invocation-identity',
    schemaVersion: 1,
    runId: process.env.GUI_E2E_RUN_ID ?? null,
    invocationId: process.env.GUI_E2E_INVOCATION_ID ?? null,
    sourceCommit: process.env.GUI_E2E_SOURCE_COMMIT ?? null,
    sourceFingerprint: process.env.GUI_E2E_SOURCE_FINGERPRINT ?? null,
    workflowRunId: process.env.GITHUB_RUN_ID ?? null,
    jobId: process.env.GITHUB_JOB ?? null,
    buildManifestSha256: process.env.GUI_E2E_BUILD_MANIFEST_SHA256 ?? null,
    runtimePreflightResult: process.env.GUI_E2E_RUNTIME_PREFLIGHT ?? null,
  }
}

export const INVOCATION_IDENTITY_FIELDS = [
  'runId',
  'invocationId',
  'sourceCommit',
  'sourceFingerprint',
]

export function missingInvocationIdentity(identity) {
  if (identity === null || typeof identity !== 'object') {
    return [...INVOCATION_IDENTITY_FIELDS]
  }
  return INVOCATION_IDENTITY_FIELDS.filter(
    key => typeof identity[key] !== 'string' || identity[key].length === 0,
  )
}

/**
 * Persist one case's evidence.
 *
 * `verdict` is written verbatim — this module never upgrades an outcome. The canonical
 * values are PASS / FAIL / PARTIAL / NOT_RUN; a spec may use a more specific **non-passing**
 * label (e.g. `PENDING_REQUIRES_TN01`) when it records a known historical defect, and the
 * guard below permits that as long as the verdict is not claiming success.
 *
 * When the caller omits `verdict`, it is derived from whether an `error` was supplied, so
 * a spec that forgets to pass one cannot produce a PASS for a failing case.
 *
 * `extra` carries per-case measurements. It is spread into the record rather than
 * nested, and it is `redact`ed like `notes`: a measurement that happens to include a
 * path or a command must not smuggle a secret past the redaction step.
 */
export async function writeEvidence(
  caseId,
  { verdict, terminal, window, command, notes, error, extra, lifecycle } = {},
) {
  // ## The guard is against *claiming success*, not against specific labels
  //
  // The original rule was `error ⇒ verdict must be FAIL`. That rejected
  // `PENDING_REQUIRES_TN01`, which is a legitimate non-passing label for a known
  // historical defect — and it did so *after* the run had already failed, so the
  // evidence write threw and the real failure was replaced by a guard error:
  //
  //   Error: writeEvidence(e2e-02): verdict PENDING_REQUIRES_TN01 contradicts the recorded error
  //
  // The danger this guard exists for is a PASS written over a failure. So: an error may
  // never accompany a passing verdict, and any other explicit non-passing label is
  // allowed. A verdict that claims success is the only one rejected.
  const PASSING = new Set(['PASS', 'OK', 'SUCCESS'])
  /*
   * A `NOT_RUN` note is a second, independent source of "this did not run".
   *
   * Measured on `e2e-12`: its case returned early because the fixture had no second
   * host, pushed a note starting `NOT_RUN:`, and `after()` computed `PASS` from an
   * empty failure list. The report counted it as passed. A spec's own note is the
   * place a skip is recorded, so it has to be able to veto a pass; otherwise "the
   * precondition was missing" and "the product worked" are indistinguishable.
   */
  const noteList = Array.isArray(notes)
    ? notes
    : typeof notes === 'string'
      ? [notes]
      : []
  const skipped = noteList.some(
    note => typeof note === 'string' && /\bNOT_RUN\b/.test(note),
  )
  const derived = error ? 'FAIL' : skipped ? 'NOT_RUN' : undefined
  const resolved = verdict ?? derived ?? 'NOT_RUN'
  if (error && verdict && PASSING.has(String(verdict).toUpperCase())) {
    throw new Error(
      `writeEvidence(${caseId}): verdict ${verdict} contradicts the recorded error`,
    )
  }
  if (skipped && verdict && PASSING.has(String(verdict).toUpperCase())) {
    throw new Error(
      `writeEvidence(${caseId}): verdict ${verdict} contradicts a NOT_RUN note`,
    )
  }

  const dir = path.join(ARTIFACTS, caseId)
  mkdirSync(path.join(dir, 'screens'), { recursive: true })

  let screenshot = null
  /*
   * ## A case that restarted the app has no session to photograph
   *
   * Measured on `rc-task04-restore`: the case stops the app and starts a new process to
   * prove the restore survives a real startup, which is the whole point of that case.
   * The WebDriver session belonged to the process that was killed, so `screenshot`
   * returns `ECONNREFUSED` — and wdio records that error **against the spec**, turning
   * a run whose every assertion passed into `FAILED in … rc-task04-restore.e2e.mjs`.
   *
   * The `try/catch` below already kept the exception from escaping, but wdio's own
   * command wrapper reports the failed command regardless of who catches it. A caller
   * that knows its session is gone says so, and no command is issued at all.
   */
  if (extra?.skipScreenshot !== true && globalThis.browser?.saveScreenshot) {
    try {
      const file = path.join(dir, 'screens', `${caseId}-${Date.now()}.png`)
      await globalThis.browser.saveScreenshot(file)
      screenshot = path.relative(ROOT, file)
    } catch (err) {
      notes = `${notes ?? ''}\nscreenshot failed: ${err.message}`.trim()
    }
  }

  /*
   * ## Which invocation wrote this file
   *
   * The path is fixed per case, so the file at `artifacts/<case>/<case>.json` is
   * whatever the *last* run to reach this line left there. A spec that crashes before
   * writing anything therefore leaves the previous run's PASS in place, and a runner
   * that trusts the path reads a stale result as a fresh one.
   *
   * The runner generates both ids per invocation and passes them down; this module
   * only records them. They are `null` when a spec is run by hand, which is the honest
   * answer — a hand-run spec is not an invocation the runner scheduled, and the runner
   * refuses it as evidence for one.
   */
  const runId = process.env.GUI_E2E_RUN_ID ?? null
  const invocationId = process.env.GUI_E2E_INVOCATION_ID ?? null

  const record = {
    case: caseId,
    verdict: resolved,
    recordedAt: new Date().toISOString(),
    runId,
    invocationId,
    provenance: {
      sourceFingerprint: process.env.GUI_E2E_SOURCE_FINGERPRINT ?? null,
      binarySha256: binaryInfo().sha256 ?? null,
      buildManifestSha256: process.env.GUI_E2E_BUILD_MANIFEST_SHA256 ?? null,
      runtimePreflightResult: process.env.GUI_E2E_RUNTIME_PREFLIGHT ?? null,
      workflowRunId: process.env.GITHUB_RUN_ID ?? null,
      jobId: process.env.GITHUB_JOB ?? null,
    },
    /*
     * `lifecycle` is only written by a spec that replaces the app process, and only
     * with what it actually observed. The runner treats its absence on such a spec as
     * UNPROVEN rather than assuming the restart went cleanly.
     */
    ...(lifecycle ? { lifecycle: redactDeep(lifecycle) } : {}),
    platform: platformInfo(),
    source: sourceInfo(),
    binary: binaryInfo(),
    window: window ?? null,
    /*
     * `terminal` carries the PTY snapshot — the one field where a shell prompt is the
     * *subject* of the measurement rather than incidental output. It went through
     * neither `redact` nor `redactDeep` (measured: e2e-01's `bufferTail` held a real
     * `user@machine` while every other field was clean), so the rule that covers notes
     * and measurements was silently not covering this one.
     */
    terminal: terminal ? redactDeep(terminal) : null,
    // Raw command buffer evidence: when a case fails only in CI, the buffer tail is
    // what makes the difference diagnosable without a re-run. It is also a PTY
    // snapshot — the same `user@machine` exposure as `terminal`, and it was passing
    // through untouched for the same reason.
    command: command ? redactDeep(command) : null,
    screenshot,
    notes: notes ? redact(notes) : undefined,
    error: error ? redact(error) : undefined,
    ...(extra ? { extra: redactDeep(extra) } : {}),
  }
  const file = path.join(dir, `${caseId}.json`)
  writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`)
  return file
}

/** `redact` every string inside a JSON-shaped measurement tree. */
function redactDeep(value) {
  if (typeof value === 'string') return redact(value)
  if (Array.isArray(value)) return value.map(redactDeep)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [
        key,
        // Keyed by name, because `redact` only recognises `password: x` in a single
        // string. A measurement written as `{ password: 'hunter2' }` reaches it as
        // two separate strings — the key in one call, the value in another — and
        // neither looks like a secret on its own. Measured: that shape passed
        // through untouched before this check existed.
        SECRET_KEY.test(key) ? '[redacted]' : redactDeep(inner),
      ]),
    )
  }
  return value
}

/**
 * Names that make a value a secret regardless of what the value looks like.
 *
 * Deliberately broad: a measurement is not supposed to contain any of these, so a
 * false positive costs one unreadable number while a false negative writes a
 * credential to a committed artefact.
 */
const SECRET_KEY =
  /^(pass(word|phrase)?|secret|token|api[-_]?key|private[-_]?key|credential|authorization)$/i
