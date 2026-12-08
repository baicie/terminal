#!/usr/bin/env node
/**
 * Run the native GUI E2E suite against the real Tauri app.
 *
 * Responsibilities, all of which exist because getting them wrong is how a GUI
 * test suite becomes dangerous or useless:
 *
 *   • build with the `gui-e2e` feature (never the default feature set);
 *   • create a throwaway profile so the app cannot touch the real database, Vault
 *     or SSH keys — on Windows that means USERPROFILE/APPDATA/LOCALAPPDATA too;
 *   • refuse to run when the binary was NOT built with the feature, with the
 *     reason spelled out rather than a bare timeout;
 *   • never turn a failed spawn into a silent exit 1 (see `gui-e2e-platform.mjs`).
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import {
  stopOwnedAppProcesses,
  waitForOwnedProcessesGone,
} from '../e2e/gui/fixtures/app-process.mjs'
import { readLedger } from '../e2e/gui/fixtures/case-ledger.mjs'
import { describePreflight, preflightProfile } from './build-preflight.mjs'
import { computeSourceFingerprint } from './check-verification-evidence.mjs'
import { sqliteProblem } from './gui-e2e-preconditions.mjs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import * as verdictModule from './gui-e2e-verdict.mjs'
import {
  appBinaryPath,
  binaryHasWebDriver,
  describeFailure,
  isolatedProfileEnv,
  IS_WINDOWS,
  runCommand,
} from './gui-e2e-platform.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')

function log(message) {
  console.log(`[gui-e2e] ${message}`)
}

function fail(message) {
  console.error(`[gui-e2e] ${message}`)
  process.exit(1)
}

const argv = process.argv.slice(2)
const flags = new Set(argv.filter(a => a.startsWith('--')))
const specArgs = argv
  .map((arg, index) => (arg === '--spec' ? ['--spec', argv[index + 1]] : null))
  .filter(Boolean)
  .flat()
  .filter(v => v !== undefined)

/*
 * ## Refuse to start when an explicit spec is not on disk
 *
 * Measured five times in one session: a GUI run takes five to ten minutes of Rust
 * compilation before the first assertion, and switching branches inside that window
 * meant the run measured a different file than intended — an old case whose title read
 * as a pass, or a spec that was not on disk at all (wdio then fails with
 * `spec file(s) ... not found` *after* the build, having spent the whole budget).
 *
 * The explicit-spec path is the one a developer uses for a single case, and it is the
 * one where the mistake happened. Listing the directory cannot go stale that way, so the
 * check is scoped to `--spec` and costs one `existsSync` per argument.
 *
 * Placed **before the build**: a guard that runs after five minutes of compilation has
 * already cost the thing it exists to save. Measured — the first version sat next to the
 * spec list, which is below the build, and a missing `--spec` still compiled the whole
 * binary before failing.
 */
const explicitSpecsForGuard = argv
  .map((arg, index) => (arg === '--spec' ? argv[index + 1] : null))
  .filter(value => typeof value === 'string')
for (const spec of explicitSpecsForGuard) {
  const resolved = path.resolve(path.join(ROOT, 'e2e/gui'), spec)
  if (!existsSync(resolved)) {
    console.error(
      `[gui-e2e] refusing to start: ${spec} is not on disk. A run started from another ` +
        'branch would compile for minutes and then measure nothing.',
    )
    process.exit(1)
  }
}

const skipBuild = flags.has('--no-build')

if (!skipBuild) {
  /*
   * One build wrapper, not ad-hoc Tauri arguments. `build-tauri.mjs` records the measured
   * binary hash, source fingerprint and requested/observed feature set; the runtime
   * preflight below reads that manifest back rather than trusting the command that made it.
   */
  log('building the app through the build contract (gui-e2e)')
  const build = runCommand(
    process.execPath,
    ['scripts/build-tauri.mjs', '--mode', 'gui-e2e', '--profile', 'release'],
    { cwd: ROOT, env: process.env },
  )
  if (!build.ok) fail(describeFailure('build-tauri', build))

  // ## Verify the probe actually landed in the bundle
  //
  // Measured on the Windows runner: every spec failed with `the read-only GUI E2E
  // probe is absent — the frontend was built without VITE_TERMINAL_GUI_E2E=1`, while
  // the same run built the frontend twice without complaint. `tauri build` runs
  // `beforeBuildCommand` itself, so a build that loses the variable produces a
  // perfectly good binary with no probe in it — and the failure then looks like a
  // product defect in every spec instead of a build misconfiguration.
  //
  // Checking the artifact here turns that into one message at the point it happened.
  const probePath = path.join(ROOT, 'dist', 'js')
  let probeFound = false
  try {
    probeFound = readdirSync(probePath).some(name =>
      name.startsWith('gui-e2e-probe'),
    )
  } catch {
    probeFound = false
  }
  if (!probeFound) {
    fail(
      'the GUI E2E probe is missing from dist/js after the build.\n' +
        `  looked in: ${path.relative(ROOT, probePath)}\n` +
        '  `tauri build` runs beforeBuildCommand itself; if that step did not inherit\n' +
        '  VITE_TERMINAL_GUI_E2E=1 the bundle is a normal production build and every\n' +
        '  spec fails claiming the probe is absent. Re-run, and if it persists check\n' +
        '  that the variable reaches the beforeBuildCommand subprocess.',
    )
  }

  // ## The file-picker substitution is a second, independent flag site
  //
  // Same failure, different symptom. Measured on this machine: a run whose binary had
  // no `__terminalE2EFilePickerMarker` still printed **6 passing** for e2e-06, while
  // its evidence recorded `notRunCount: 9` and a null marker. Every upload/download
  // case had returned early, so nothing was driven and nothing failed — the exact
  // shape the probe guard above exists to prevent, one build flag later.
  //
  // Checking the chunk here is what makes that a build error instead of a green run
  // that proves nothing.
  let pickerFound = false
  try {
    pickerFound = readdirSync(probePath).some(name =>
      name.startsWith('e2e-file-picker'),
    )
  } catch {
    pickerFound = false
  }
  if (!pickerFound) {
    fail(
      'the E2E file-picker substitution is missing from dist/js after the build.\n' +
        `  looked in: ${path.relative(ROOT, probePath)}\n` +
        '  Without it every upload/download case records NOT_RUN while the spec\n' +
        '  still reports "passing", so the suite would prove nothing about real bytes.',
    )
  }
}

const binary = appBinaryPath(ROOT)
const marker = binaryHasWebDriver(binary)
if (!marker.present) {
  fail(
    `the app binary cannot be used for GUI E2E.\n` +
      `  path:   ${binary}\n` +
      `  reason: ${marker.reason}\n` +
      (marker.reason === 'binary missing'
        ? '  It was not built. Re-run without --no-build.'
        : '  Rebuild: node scripts/build-tauri.mjs --mode gui-e2e --profile release'),
  )
}

const sourceFingerprint =
  process.env.GUI_E2E_SOURCE_FINGERPRINT ?? (await computeSourceFingerprint())
const binarySha256 = createHash('sha256')
  .update(readFileSync(binary))
  .digest('hex')
/*
 * Runtime preflight reads the build's own manifest. The path and feature checks above are
 * static; this is the part that binds the executable that will run to the source and
 * feature set the build actually recorded.
 */
const manifestPath = path.join(
  ROOT,
  'src-tauri',
  'target',
  'release',
  'build-manifest.json',
)
if (!existsSync(manifestPath)) {
  fail(
    `the GUI E2E build has no manifest at ${path.relative(ROOT, manifestPath)}.\n` +
      '  Build it through `node scripts/build-tauri.mjs --mode gui-e2e --profile release`; ' +
      'a binary without provenance is not a runnable acceptance artifact.',
  )
}
const manifestBytes = readFileSync(manifestPath)
let buildManifest
try {
  buildManifest = JSON.parse(manifestBytes.toString('utf8'))
} catch (error) {
  fail(`the build manifest is not valid JSON: ${error.message}`)
}
const buildManifestSha256 = createHash('sha256')
  .update(manifestBytes)
  .digest('hex')
const sourceCommit = buildManifest.source?.commit ?? null
if (
  buildManifest.mode !== 'gui-e2e' ||
  buildManifest.observed?.hasGuiE2E !== true
) {
  fail(
    `the manifest does not describe a GUI E2E build: mode=${buildManifest.mode}, ` +
      `hasGuiE2E=${buildManifest.observed?.hasGuiE2E}`,
  )
}
if (buildManifest.artifacts?.binarySha256 !== binarySha256) {
  fail(
    `the binary does not match its manifest: manifest ${buildManifest.artifacts?.binarySha256}, ` +
      `on disk ${binarySha256}`,
  )
}
if (buildManifest.source?.fingerprint !== sourceFingerprint) {
  fail(
    `the build was made from different sources: manifest ${buildManifest.source?.fingerprint}, ` +
      `current tree ${sourceFingerprint}`,
  )
}

const home = path.join(
  os.tmpdir(),
  `terminal-gui-e2e-${process.pid}-${Date.now()}`,
)
const profile = isolatedProfileEnv(home)
for (const dir of [
  home,
  profile.APPDATA,
  profile.LOCALAPPDATA,
  profile.XDG_CONFIG_HOME,
]) {
  mkdirSync(dir, { recursive: true })
}

/*
 * ## The profile is checked before the app can touch it
 *
 * `build-preflight.mjs` had a `preflightProfile` that answered exactly this question — "does
 * the directory the app will use resolve inside the throwaway root, with no symlink
 * escaping" — and **nothing in the repository called it**. Its only appearances were its own
 * tests and four comments in this file that were about the SSH host-key preflight, a
 * different thing entirely.
 *
 * That is the shape the task book warns about: a guard that exists, is tested, and is not
 * wired to anything. The check runs here, after the directories are created and **before**
 * the app starts, which is the only window in which it can prevent a real profile from being
 * opened.
 *
 * A failure stops the run. Continuing would mean the rest of the suite describes a profile
 * nobody chose.
 */
const profilePreflight = preflightProfile({
  configDir: profile.TERMINAL_GUI_E2E_CONFIG_DIR,
  home,
})
if (!profilePreflight.ok) {
  fail(
    `refusing to run: the isolated profile does not hold.\n  ${describePreflight(profilePreflight)}`,
  )
}
log(`profile preflight: ${profilePreflight.checks.length} check(s) passed`)

log(`binary ${path.relative(ROOT, binary)}`)
log(`isolated profile ${home}`)
log(
  `isolation env: ${Object.keys(profile)
    .map(key => `${key}=${path.relative(home, profile[key]) || '.'}`)
    .join(' ')}`,
)

// Seed a real SSH host before the app starts, so the dock spec exercises a live
// connection instead of the empty state.
//
// ## Why this is no longer opt-in
//
// It was `--with-ssh-fixture`, and no workflow passed it — so every CI run had no
// SSH host, the dock spec took its empty-state branch, and the cases that need a
// live connection recorded NOT_RUN instead of running. The opt-in turned the
// interesting half of the suite off by default and nothing noticed.
//
// The fixture needs `sshd` and `ssh-keygen` at Unix paths, which Windows does not
// have. So availability is probed rather than assumed:
//
//   * available → start it, and `GUI_E2E_SSH_PORT` tells the specs they may connect;
//   * unavailable → no fixture, and the reason is printed and carried into the
//     evidence summary, so a run without a host is visibly different from one that
//     never tried.
//
// `--no-ssh-fixture` forces the old behaviour for a machine that cannot run one.
const sshFixtureRequested = !flags.has('--no-ssh-fixture')
let fixture = null
let fixtureSkipReason = null

/*
 * ## Refuse to run the SSH-backed suite on a Node that cannot start the fixture
 *
 * Measured on this machine: Node 22.12.0, `node:sqlite` is `No such built-in module`.
 * The fixture starts sshd and then cannot write the host row, so it is declared
 * unavailable — and **every spec still reports green**. `e2e-03` was observed at
 * "11 passing, exit 0" with `verdict: PARTIAL`, `notRunCount: 10` and every remote case
 * recording NOT_RUN. The reason existed only as one line of `fixtureSkipReason` in a
 * summary written after the run.
 *
 * A run that cannot touch a server must not look like a run that checked one. This is
 * checked here rather than left to the fixture's own error message because by then the
 * suite has already started, and wdio's reporter is what a reader looks at.
 */
function requireSqliteForFixture() {
  if (!sshFixtureRequested) return
  const problem = sqliteProblem(createRequire(import.meta.url))
  if (problem !== null) fail(problem)
}
requireSqliteForFixture()

if (sshFixtureRequested) {
  try {
    const { startSeededSshd } =
      await import('../e2e/gui/fixtures/seed-sftp-host.mjs')
    log('starting a throwaway sshd and seeding a host into the profile')
    fixture = await startSeededSshd({ home })
    log(
      `sshd on 127.0.0.1:${fixture.port}; host row written to ${fixture.databaseFile}`,
    )
    /*
     * A second server, for the cases that need two *different* hosts.
     *
     * `e2e-03` records "host switch with two connected hosts" as NOT_RUN because it
     * has only one. A second sshd on its own port with its own host key is what makes
     * "the panel follows the tab, not the last connection" checkable: with one server
     * a wrong binding still lists the right files.
     *
     * A failure here is not fatal — the single-host cases still run, and the two-host
     * case keeps recording NOT_RUN with the reason.
     */
    try {
      fixture.secondary = await startSeededSshd({
        home,
        label: 'E2E Second',
        hostId: 'e2e-sftp-host-second',
      })
      log(`second sshd on 127.0.0.1:${fixture.secondary.port}`)
    } catch (error) {
      log(`no second sshd: ${error.message}`)
    }

    /*
     * DDQ11 — a controllable proxy in front of the **first** host, so a spec can break
     * that host's network and leave the other one alone.
     *
     * ## Why a proxy and not a firewall rule
     *
     * The property under test is isolation between two connections: A loses its network,
     * B keeps working, A recovers. Turning the daemon off would test something different
     * (the server is gone, not the path to it) and would also break the fixture for every
     * later spec. A byte-forwarding proxy can be told "stop forwarding" and "start again"
     * while both daemons stay healthy, which is exactly the shape of a user's Wi-Fi
     * dropping.
     *
     * The proxy is `pause`d, not closed: closing would make the port refuse new
     * connections, while a paused proxy accepts and holds — the shape that exercises the
     * client's own deadline instead of the kernel's.
     *
     * Optional: a spec that needs it records NOT_RUN when it is absent, and every other
     * spec keeps using `GUI_E2E_SSH_PORT` against the daemon directly.
     */
    try {
      const { startShapingProxy } = await import('./sftp-shaping-proxy.mjs')
      const { createServer } = await import('node:http')
      const proxy = await startShapingProxy({ targetPort: fixture.port })
      /*
       * ## The control channel, and why it is a real one
       *
       * A spec runs in a WDIO worker — a different process from this one — so it cannot
       * call `proxy.pause()` directly, and the in-page probe cannot either: the proxy
       * lives in Node. The first design tried to expose a `pauseGatedProxy` method on the
       * renderer probe, which would have been a function that does nothing, on a surface
       * whose whole purpose is to be trustworthy.
       *
       * So the runner listens on loopback and the spec calls it with `fetch`. Bound to
       * 127.0.0.1 with an ephemeral port, reachable only from this machine, and it
       * disappears with this process. Two verbs only: pause and resume. It cannot read
       * the profile, cannot reach a session, and returns the proxy's own counters so the
       * spec can prove the interruption had something to interrupt.
       */
      const control = createServer((request, response) => {
        const send = (status, body) => {
          response.writeHead(status, { 'content-type': 'application/json' })
          response.end(JSON.stringify(body))
        }
        if (request.url === '/pause') {
          proxy.pause()
          send(200, { ok: true, ...proxy.stats })
          return
        }
        if (request.url === '/resume') {
          proxy.resume()
          send(200, { ok: true, ...proxy.stats })
          return
        }
        if (request.url === '/stats') {
          send(200, { ok: true, paused: proxy.isPaused(), ...proxy.stats })
          return
        }
        send(404, { ok: false, reason: `no such control ${request.url}` })
      })
      await new Promise((resolve, reject) => {
        control.once('error', reject)
        control.listen(0, '127.0.0.1', resolve)
      })
      const controlPort = control.address().port
      fixture.gated = proxy
      fixture.control = control
      fixture.controlPort = controlPort
      log(
        `pausable proxy for the first host on 127.0.0.1:${proxy.port}, ` +
          `control on 127.0.0.1:${controlPort}`,
      )
    } catch (error) {
      log(`no pausable proxy: ${error.message}`)
    }
  } catch (error) {
    // A missing daemon is not a failed suite. It is a missing precondition, and it
    // is reported as one — the specs then record NOT_RUN for the cases that need it
    // instead of failing on a timeout that says nothing about the product.
    fixtureSkipReason = error.message
    log(`no SSH fixture: ${error.message}`)
  }
}

/**
 * Run the specs, isolating each from the next, and judge each on three dimensions.
 *
 * ## Why per-spec instead of one `wdio run`
 *
 * `maxInstances: 1` means one app process serves every spec, so state carried over:
 * measured, `e2e-03` ends with the dock open on a connected SSH host, and running it
 * *before* `e2e-01` made the launch-state assertions fail — the suite only worked in
 * the one order it was written in.
 *
 * Two things were tried first and both were wrong:
 *
 *   * closing the extra tab in a baseline hook — closing a tab does not dispose its
 *     PTY, so `e2e-01` still saw two `[data-terminal-workbench]` nodes;
 *   * resetting the dock and route per suite — that fixed the dock, but the active
 *     tab was still the previous spec's SSH session, so the readiness assertions
 *     read a connection that had never shown a local prompt.
 *
 * A fresh process per spec is the only reset that makes the order irrelevant, and it
 * is cheap next to the build: each spec already pays for a WebDriver session.
 * `--one-run` keeps the old single-process behaviour for debugging state carry-over.
 *
 * ## How a result becomes green
 *
 * `scripts/gui-e2e-verdict.mjs` holds the whole contract, and this function's only job
 * is to gather its inputs honestly: the process result as the OS reported it, the
 * evidence file the spec wrote **for this invocation**, and the case counts from the
 * report the reporter wrote for this invocation. Nothing here reads a message.
 *
 * The previous rule was one line — "evidence says PASS, so a non-zero exit is
 * teardown" — and it could not tell a clean restart apart from a spec that wrote PASS
 * and then called `process.exit(1)`.
 */
async function runSpecs(specFiles, environment) {
  if (process.env.GUI_E2E_ONE_RUN || specFiles.length === 0) {
    return runCommand('npx', ['wdio', 'run', 'wdio.conf.mjs', ...specArgs], {
      cwd: path.join(ROOT, 'e2e/gui'),
      env: environment,
    })
  }

  /*
   * ## One run id, one invocation id per spec
   *
   * `runId` names the whole suite invocation and is what the summary is filed under.
   * `invocationId` is unique per spec, so two runs of the same spec an hour apart
   * cannot be confused — which is exactly what the fixed evidence path makes easy.
   *
   * Both are generated here and passed down through the environment. A spec cannot
   * choose its own: an id a spec could set is an id a stale file could also claim.
   */
  const runId = process.env.GUI_E2E_RUN_ID ?? `gui-${Date.now()}-${process.pid}`
  /*
   * Fixed evidence paths accumulate across invocations. A suite run must clear the
   * case reports it is about to write *before* the first spec starts; otherwise a
   * spec that crashes before its `after()` leaves the previous run's PASS in place,
   * and a mixed-directory qualification can read two different runs. The runner
   * already removes each spec's file before running it; this also removes the W4
   * matrix and any case file for a required case that this invocation did not run.
   */
  if (process.env.GUI_E2E_KEEP_EVIDENCE !== '1') {
    for (const dir of [
      'e2e-01',
      'e2e-02',
      'e2e-03',
      'e2e-04',
      'e2e-05',
      'e2e-06',
      'e2e-07',
      'e2e-08',
      'e2e-09',
      'e2e-10-sftp-two-host',
      'e2e-11',
      'w4-visual',
    ]) {
      rmSync(path.join(ROOT, 'e2e/gui/artifacts', dir, `${dir}.json`), {
        force: true,
      })
    }
    rmSync(path.join(ROOT, 'e2e/gui/artifacts/w4/w4.json'), { force: true })
  }
  const outcomes = []
  for (const spec of specFiles) {
    /*
     * ## The case id is read from the spec, not derived from its filename
     *
     * They are not the same thing, and assuming they were made the new gate report a
     * spec that passed six of six as `FAIL — the spec wrote no evidence file`.
     *
     * Measured: `./specs/e2e-01-startup.e2e.mjs` writes its evidence under
     * `artifacts/e2e-01/` because its `CASE` constant is `'e2e-01'`. `path.basename(spec,
     * '.e2e.mjs')` yields `e2e-01-startup`, so the runner deleted and then looked for a
     * file that never existed — `MISSING` on a spec whose six cases all passed.
     *
     * Most specs do match their filename (`rc-task23-reconnect-scenarios`), which is why
     * the shortcut looked right. `e2e-01` … `e2e-09` and `rc-ssh-output-diagnosis` do
     * not. Reading `CASE` from the source is the only rule that holds for both.
     */
    const caseId = readSpecCaseId(spec)
    const invocationId = `${runId}/${caseId}`
    const ownerId = invocationId
    /*
     * ## The evidence file is removed before the spec runs
     *
     * Removing it is what turns "the file says PASS" into "this invocation wrote a
     * file at all". Without it, a spec that dies before its `after()` hook leaves the
     * previous run's PASS in place, and every identity check below would be comparing
     * against a file that was never this run's. The check still exists — a spec could
     * restore an old file — but the common case is closed here.
     */
    const evidenceFile = path.join(
      ROOT,
      'e2e/gui/artifacts',
      caseId,
      `${caseId}.json`,
    )
    rmSync(evidenceFile, { force: true })
    /*
     * The ledger is removed for the same reason: a run that records no case must not be
     * read against the previous run's cases.
     */
    const ledgerFile = path.join(
      ROOT,
      'e2e/gui/artifacts/json',
      `ledger-${invocationId.replace(/[^A-Za-z0-9._-]/g, '_')}.jsonl`,
    )
    rmSync(ledgerFile, { force: true })

    const startedAt = new Date().toISOString()
    log(`running ${spec} in its own app process (invocation ${invocationId})`)
    const specHome = profileHomeFor(spec)
    const run = runCommand(
      'npx',
      ['wdio', 'run', 'wdio.conf.mjs', '--spec', spec],
      {
        cwd: path.join(ROOT, 'e2e/gui'),
        env: {
          ...environment,
          // A distinct profile per spec: the app is new, so its state must be too.
          GUI_E2E_HOME: specHome,
          // ## Recomputed from the spec's own home
          //
          // `TERMINAL_GUI_E2E_CONFIG_DIR` is an absolute path the app reads directly.
          // Copying the parent's value here would point every spec at the *first*
          // spec's profile — the app would open one database while the harness
          // inspected another, which is the same class of mismatch that made Windows
          // fail. Derive it from the home this spec will use.
          TERMINAL_GUI_E2E_CONFIG_DIR:
            isolatedProfileEnv(specHome).TERMINAL_GUI_E2E_CONFIG_DIR,
          GUI_E2E_RUN_ID: runId,
          GUI_E2E_INVOCATION_ID: invocationId,
          GUI_E2E_OWNER_ID: ownerId,
          GUI_E2E_CASE_LEDGER: ledgerFile,
        },
      },
    )

    const judged = judgeInvocation({
      spec,
      caseId,
      runId,
      invocationId,
      startedAt,
      run,
    })
    /*
     * The app a spec drove must be gone before the next spec starts. This is both
     * isolation and the lifecycle boundary the two-stage restore relies on: Stage B is
     * only allowed to start after Stage A's process exited normally.
     */
    const cleanup = await waitForOwnedProcessesGone({
      binaryPath: environment.GUI_E2E_BINARY,
      ownerId,
      profileId: specHome,
    })
    if (!cleanup.gone) {
      const stopped = await stopOwnedAppProcesses({
        binaryPath: environment.GUI_E2E_BINARY,
        ownerId,
        profileId: specHome,
      })
      judged.finalVerdict = 'FAIL'
      judged.problems.push(
        `the application process did not exit after wdio finished` +
          (cleanup.reason ? ` (${cleanup.reason})` : '') +
          `; fallback cleanup: ${JSON.stringify(stopped.stopped)}`,
      )
      judged.processCleanup = { cleanup, stopped }
    }
    outcomes.push(judged)
  }

  /* `FAIL` is the only verdict that reddens the run; `PARTIAL` keeps its declared gap. */
  const hardFailures = outcomes.filter(o => o.finalVerdict === 'FAIL')
  const partials = outcomes.filter(o => o.finalVerdict === 'PARTIAL')
  for (const outcome of partials) {
    log(`${outcome.specId}: PARTIAL — ${outcome.problems[0] ?? 'declared gap'}`)
  }
  for (const outcome of hardFailures) {
    log(
      `${outcome.specId}: ${outcome.finalVerdict} — ${outcome.problems[0] ?? 'no reason recorded'}`,
    )
  }

  /*
   * The per-invocation records are written next to the summary so a reader can see how
   * each spec was judged without reconstructing it from the log. They are the answer to
   * "was this green because it passed, or because the runner stopped looking".
   */
  writeFileSync(
    path.join(ROOT, 'e2e/gui/artifacts/run-verdicts.json'),
    `${JSON.stringify({ runId, generatedAt: new Date().toISOString(), outcomes }, null, 2)}\n`,
  )

  return {
    ok: hardFailures.length === 0,
    // The first failure's status is what the process exit code should be, and its
    // spawn error (if any) is the one worth printing.
    status:
      hardFailures.length === 0 ? 0 : (hardFailures[0].process.status ?? 1),
    error: hardFailures[0]?.process.error,
  }
}

/**
 * The profile directory one spec gets.
 *
 * ## Why this is a function and not an expression written twice
 *
 * It *was* written twice, and the two copies drifted the moment one of them changed:
 *
 *   seeding loop   `${home}-${path.basename(spec, '.e2e.mjs')}`   → `…-e2e-03-sftp-dock`
 *   spec launch    `${home}-${caseId}`                            → `…-e2e-03`
 *
 * The seeding wrote host rows, `known_hosts` and the SFTP root into one directory while the
 * app opened the other, empty one. Measured on run 46590872947 (macOS and Linux, identical):
 * `no card labelled E2E Second`, `snippets is REQUIRED but did not open`, commands echoing
 * with no output — five specs failing for one reason, none of which resembles the others.
 *
 * Both callers use `caseId`, which is read from the spec's own `CASE` constant. The
 * filename is not the case id for `e2e-01`…`e2e-09` or `rc-ssh-output-diagnosis`, and
 * deriving it from the filename is what created the split in the first place.
 */
function profileHomeFor(spec) {
  return `${home}-${profileGroupFor(spec)}`
}

/**
 * The profile a spec shares with its stages, or its own case id.
 *
 * A two-stage scenario must run Stage B against the exact profile Stage A restored. The
 * case ids remain distinct because each stage writes its own evidence and wdio report, but
 * the directory they open is one.
 */
function profileGroupFor(spec) {
  /*
   * Staged scenarios share one profile across a process boundary.
   *
   * Kept as an explicit map rather than a `*-stage-*` pattern: matching the suffix
   * would silently group any future spec that happens to use the word, and the whole
   * point of the group is that Stage B opens the exact profile Stage A wrote. The
   * reset pair gets its own group so the in-process reset spec does not share state
   * with the process-restart scenario.
   */
  const staged = new Map([
    ['rc-task04-restore-stage-a.e2e.mjs', 'rc-task04-restore'],
    ['rc-task04-restore-stage-b.e2e.mjs', 'rc-task04-restore'],
    ['ddq16-reconnect-reset-stage-a.e2e.mjs', 'ddq16-reconnect-reset-restart'],
    ['ddq16-reconnect-reset-stage-b.e2e.mjs', 'ddq16-reconnect-reset-restart'],
  ])
  const scenario = staged.get(path.basename(spec))
  if (scenario !== undefined) return scenario
  return readSpecCaseId(spec)
}

/**
 * The `CASE` constant a spec writes its evidence under.
 *
 * One place, because the id is used twice — to delete the previous file and to read the
 * new one — and two derivations of "the same" id is exactly how those drift apart.
 *
 * A spec that cannot be read falls back to its filename stem, which is what most specs
 * use anyway. The fallback is visible: the spec will then be judged `MISSING`, and the
 * line says so.
 */
function readSpecCaseId(spec) {
  const file = path.resolve(path.join(ROOT, 'e2e/gui'), spec)
  try {
    const source = readFileSync(file, 'utf8')
    const match = /^const CASE = '([^']+)'$/m.exec(source)
    if (match !== null) return match[1]
  } catch {
    // Fall through: the spec is unreadable, and its own run will say why.
  }
  return path.basename(spec, '.e2e.mjs')
}

/**
 * Gather one invocation's three dimensions and ask the contract to judge them.
 *
 * Kept separate from `runSpecs` so the gathering is readable next to the rule it
 * feeds: everything here is an observation, and the decision lives in one place.
 */
function judgeInvocation({
  spec,
  caseId,
  runId,
  invocationId,
  startedAt,
  run,
}) {
  const { classifySpecOutcome, readSpecContract } = verdictModule
  const specFile = path.resolve(path.join(ROOT, 'e2e/gui'), spec)
  let contract = { expectedCases: null, allowsProcessRestart: false }
  try {
    contract = readSpecContract(readFileSync(specFile, 'utf8'))
  } catch {
    // A spec that cannot be read will fail on its own; the contract stays unknown.
  }

  let evidence = null
  try {
    evidence = JSON.parse(
      readFileSync(
        path.join(ROOT, 'e2e/gui/artifacts', caseId, `${caseId}.json`),
        'utf8',
      ),
    )
  } catch {
    evidence = null
  }

  return {
    ...classifySpecOutcome({
      specId: spec,
      invocation: { runId, invocationId, startedAt },
      contract,
      process: { status: run.status, signal: run.signal, error: run.error },
      evidence,
      ...readInvocationCases(invocationId),
    }),
    process: run,
  }
}

/**
 * The cases this invocation executed, from the ledger the `afterTest` hook appends to.
 *
 * ## Why the ledger and not the wdio JSON report
 *
 * The report is written in `onRunnerEnd`, which does not run when the session dies. A
 * restart spec's teardown kills the session after every case has finished, so its report
 * is 0 bytes while its six cases all passed (measured on `rc-task04-restore`).
 *
 * The ledger is appended once per case from wdio's own result object, so it survives that
 * death and records the same facts. Both sources are read and compared: a disagreement is
 * reported rather than silently resolved in whichever direction is convenient.
 */
function readInvocationCases(invocationId) {
  const safe = invocationId.replace(/[^A-Za-z0-9._-]/g, '_')
  return {
    ledger: readLedger(
      path.join(ROOT, 'e2e/gui/artifacts/json', `ledger-${safe}.jsonl`),
    ),
    report: readInvocationReport(invocationId),
  }
}

/** The wdio JSON report, when the session reached `onRunnerEnd`. */
function readInvocationReport(invocationId) {
  const safe = invocationId.replace(/[^A-Za-z0-9._-]/g, '_')
  const file = path.join(
    ROOT,
    'e2e/gui/artifacts/json',
    `invocation-${safe}.json`,
  )
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

// Which specs to run, in order. An explicit `--spec` wins so a developer can run one
// case; otherwise every spec, alphabetically, which is the documented order.
const explicitSpecs = argv
  .map((arg, index) => (arg === '--spec' ? argv[index + 1] : null))
  .filter(value => typeof value === 'string')
const specFiles = flags.has('--one-run')
  ? []
  : explicitSpecs.length > 0
    ? explicitSpecs
    : readdirSync(path.join(ROOT, 'e2e/gui/specs'))
        .filter(name => name.endsWith('.e2e.mjs'))
        .sort()
        .map(name => `./specs/${name}`)

// ## Every spec gets its own profile, so every profile needs the seeded host row
//
// `runSpecs` derives `${home}-${spec}` per spec (a fresh app must start from fresh
// state). Seeding only `home` left those profiles without a database, so the
// SFTP-backed cases recorded NOT_RUN against a host list that was never populated —
// and on Windows the startup gate refused to mount the UI at all, because the database
// it looked for did not exist in the profile it was actually using.
if (fixture !== null && specFiles.length > 0) {
  const { seedSftpHost, trustHostKey, mintRejectedKey } =
    await import('../e2e/gui/fixtures/seed-sftp-host.mjs')
  fixture.seededProfiles = []
  const seededHomes = new Set()
  for (const spec of specFiles) {
    const specHome = profileHomeFor(spec)
    /*
     * Two staged specs share one profile. Seeding it twice would duplicate the fixture
     * rows and make the second pass depend on `INSERT OR REPLACE` ordering rather than on
     * the restore.
     */
    if (seededHomes.has(specHome)) continue
    seededHomes.add(specHome)
    const configDir = isolatedProfileEnv(specHome).TERMINAL_GUI_E2E_CONFIG_DIR
    fixture.seededProfiles.push(
      await seedSftpHost({
        home: specHome,
        configDir,
        privateKeyPath: fixture.userKeyPath,
        port: fixture.port,
        username: fixture.username,
        label: 'E2E Local',
      }),
    )
    /*
     * The second server needs its own row in the same profile.
     *
     * Seeding it only into the parent profile left the per-spec one with a single
     * host, and the two-host case failed with "no card labelled E2E Second" — the case
     * was correct, the fixture had not put the row where the app reads it.
     */
    if (fixture.secondary) {
      await seedSftpHost({
        home: specHome,
        configDir,
        privateKeyPath: fixture.secondary.userKeyPath,
        port: fixture.secondary.port,
        username: fixture.secondary.username,
        label: 'E2E Second',
        hostId: 'e2e-sftp-host-second',
      })
    }
    /*
     * DDQ11 — a third row whose port is the **pausable proxy** in front of the first
     * daemon.
     *
     * A distinct row rather than repointing `E2E Local`: a spec that rewrote another
     * host's port would be a second write path into the profile, and every later spec
     * would then depend on the proxy still working. This row exists only for the
     * isolation case, and its host key is the first daemon's — the proxy is transparent,
     * so the key the app pins is the real one.
     */
    if (fixture.gated) {
      await seedSftpHost({
        home: specHome,
        configDir,
        privateKeyPath: fixture.userKeyPath,
        port: fixture.gated.port,
        username: fixture.username,
        label: 'E2E Gated',
        hostId: 'e2e-sftp-host-gated',
      })
    }
    /*
     * Each profile is a separate `HOME`, so each needs the host key trusted too.
     *
     * The app refuses an unknown host key. Without this the seeded host connects and
     * then fails verification, which the dock renders as an empty directory — the
     * exact shape the SFTP cases recorded NOT_RUN against for several rounds.
     */
    await trustHostKey({
      home: specHome,
      hostKeyPath: fixture.hostKeyPath,
      port: fixture.port,
    })
    /*
     * The gated row reaches the **same daemon** through the proxy, but at a different
     * TCP port — and `known_hosts` is keyed by `[host]:port`, so trusting the daemon's
     * port does not trust the proxy's.
     *
     * Measured: without this the gated session fails host-key verification, the pane
     * never leaves `Idle`, and `rc-task05` reported "the session never established" —
     * which read like a reconnect problem one level earlier than the ladder, and was
     * really a missing fixture precondition. The proxy is transparent, so the key it
     * presents is the daemon's own.
     */
    if (fixture.gated) {
      await trustHostKey({
        home: specHome,
        hostKeyPath: fixture.hostKeyPath,
        port: fixture.gated.port,
      })
    }
    if (fixture.secondary) {
      // A different server presents a different host key; trusting only the first
      // would leave the second refused with the same "unknown key" failure.
      await trustHostKey({
        home: specHome,
        hostKeyPath: fixture.secondary.hostKeyPath,
        port: fixture.secondary.port,
      })
    }
    /*
     * F22 — a host that cannot connect, seeded where the app will read it.
     *
     * `e2e-07` asserts that a failed connection explains itself in the pane. It needs a
     * row that *fails*, and the seed above points at a live daemon by design.
     *
     * The first version of that case tried to insert its own row at runtime through
     * `plugin:sql|execute`. Measured on Linux CI: the row never reached the list, so the
     * case failed before exercising anything — and a row written after the app started
     * is not how a user's profile comes to hold one anyway.
     *
     * The port is closed rather than opened-then-closed so no window exists in which the
     * connection could succeed. `e2e-07` does not depend on the *reason* being a refused
     * connection; it depends on the pane saying something.
     */
    await seedSftpHost({
      home: specHome,
      configDir,
      privateKeyPath: fixture.userKeyPath,
      // A port in the ephemeral range that this run never binds. Nothing listens, so a
      // connect is refused immediately rather than hanging on a black hole.
      port: 1,
      username: fixture.username,
      label: 'E2E Unreachable',
      hostId: 'e2e-unreachable-host',
    })
    /*
     * F22 second case: a server that answers, then refuses the credential.
     *
     * The closed port above is caught by the host-key *preflight*, so the session never
     * starts and the terminal error overlay — the surface `e2e-07` first asserted on —
     * is structurally unreachable from it. The post-preflight path needs a real server
     * with a real host key whose credential is wrong.
     *
     * The second sshd is exactly that, used against its will: its own host key is
     * trusted into this profile below, and this row carries a **different** private key
     * than the one the daemon authorises. So the preflight succeeds and the session is
     * refused — which is the terminal overlay's job to explain.
     *
     * Seeded for every profile for the same reason the unreachable row is: a spec that
     * only ran against the parent profile would find nothing on the row it clicked.
     * Only `e2e-07` uses it; the other specs match cards by label.
     */
    let rejectingLabel = null
    if (fixture.secondary) {
      const rejectingKey = await mintRejectedKey(specHome)
      if (rejectingKey !== null) {
        await seedSftpHost({
          home: specHome,
          configDir,
          privateKeyPath: rejectingKey,
          port: fixture.secondary.port,
          username: fixture.secondary.username,
          label: 'E2E Rejecting',
          hostId: 'e2e-rejecting-host',
        })
        rejectingLabel = 'E2E Rejecting'
      }
    }
    /*
     * ## The env var carries the label only if EVERY profile got the row
     *
     * `GUI_E2E_REJECTING_LABEL` is one value for the whole run, but the row is written
     * per profile. Taking the first profile's success (`?? rejectingLabel`) decouples
     * the two decisions: one profile whose key mint failed — ENOSPC, EACCES on that one
     * home — leaves the spec clicking a card its own profile does not hold, and it then
     * fails with "the seeded host card never appeared" instead of recording NOT_RUN
     * against the declared gap. That is the confusion the gap exists to avoid.
     *
     * All-or-nothing makes the env var mean "the row is everywhere", which is the only
     * claim a single global value can honestly carry.
     */
    fixture.rejectingLabels ??= []
    fixture.rejectingLabels.push(rejectingLabel)
  }
  fixture.rejectingLabel = fixture.rejectingLabels?.every(
    label => label !== null,
  )
    ? 'E2E Rejecting'
    : null
  log(`seeded ${fixture.seededProfiles.length} per-spec profile(s)`)
}

/*
 * Live-model profiles are opt-in and never part of the default suite.
 *
 * The normal runner must not require a paid endpoint, a key or a Vault password.
 * When the operator explicitly sets `GUI_E2E_LIVE_MODEL=1`, every spec profile gets
 * the same seeded model row and a Vault file. The API key is read from the child
 * environment and is never logged; a missing variable is a NOT_RUN the spec records.
 */
let liveModelReady = false
let liveModelProfileId = 'e2e-live-model'
let liveModelVaultPassword = ''
if (process.env.GUI_E2E_LIVE_MODEL === '1') {
  if (fixture === null) {
    log('live-model seed skipped: the SSH fixture is unavailable')
  } else {
    const { seedLiveModelProfile } =
      await import('../e2e/gui/fixtures/seed-live-model-profile.mjs')
    const homes = [...new Set(specFiles.map(profileHomeFor))]
    const password =
      process.env.TERMINAL_GUI_E2E_VAULT_PASSWORD ??
      randomBytes(24).toString('base64url')
    liveModelReady = homes.length > 0
    for (const specHome of homes) {
      const result = await seedLiveModelProfile({
        home: specHome,
        configDir: isolatedProfileEnv(specHome).TERMINAL_GUI_E2E_CONFIG_DIR,
        vaultPassword: password,
      })
      if (result.status !== 'READY') {
        liveModelReady = false
        log(`live-model seed: NOT_RUN (${result.reason})`)
        break
      }
      liveModelProfileId = result.profileId
    }
    if (liveModelReady) {
      liveModelVaultPassword = password
      log(`live-model seed: ready for ${homes.length} profile(s)`)
    }
  }
}

const specEnvironment = { ...process.env }
// The seed step has already copied the key into the isolated Vault. The WebDriver
// and app processes do not need the raw key, so do not leave it in their environment.
delete specEnvironment.TERMINAL_REAL_MODEL_KEY
delete specEnvironment.TERMINAL_REAL_MODEL_ENDPOINT
delete specEnvironment.TERMINAL_REAL_MODEL_ID
delete specEnvironment.TERMINAL_GUI_E2E_VAULT_PASSWORD

const run = await runSpecs(specFiles, {
  ...specEnvironment,
  GUI_E2E_BINARY: binary,
  GUI_E2E_HOME: home,
  GUI_E2E_SOURCE_FINGERPRINT: sourceFingerprint,
  GUI_E2E_SOURCE_COMMIT: sourceCommit,
  GUI_E2E_BINARY_SHA256: binarySha256,
  GUI_E2E_BUILD_MANIFEST_SHA256: buildManifestSha256,
  GUI_E2E_RUNTIME_PREFLIGHT: 'PASS',
  GUI_E2E_SSH_PORT: fixture ? String(fixture.port) : '',
  /*
   * The fixture's client key, for a spec that needs an independent read of the same
   * server (the inspector comparison uses the system ssh binary, not the product).
   */
  GUI_E2E_SSH_KEY: fixture?.userKeyPath ?? '',
  GUI_E2E_SSH_USER: fixture?.username ?? '',
  /*
   * DDQ11 — the first host's port *through a pausable proxy*.
   *
   * A spec connects the same seeded host through this port instead, so it can stop
   * forwarding and resume it mid-session. Empty when the proxy could not start; the
   * isolation case then records NOT_RUN with the reason.
   */
  GUI_E2E_SSH_GATED_PORT: fixture?.gated ? String(fixture.gated.port) : '',
  /** DDQ11 — loopback control for the pausable proxy. Empty when it did not start. */
  GUI_E2E_PROXY_CONTROL: fixture?.controlPort
    ? `http://127.0.0.1:${fixture.controlPort}`
    : '',
  /*
   * The only directory a spec may write to over SFTP.
   *
   * The fixture's sshd runs as the developer's account, so the pane can reach their
   * real `$HOME`. Handing every spec the same contained directory is what lets an
   * upload test assert on real bytes without touching user files.
   */
  GUI_E2E_REMOTE_ROOT: fixture ? fixture.remoteRoot : '',
  /*
   * The second server's writable root.
   *
   * The write case proves "these writes did not land on the other host" by reading that
   * host's directory. Reading it through the *pane* would ask the product whether the
   * product misbehaved; this is the server's own answer, from the same Node process.
   */
  GUI_E2E_REMOTE_ROOT_2: fixture?.secondary ? fixture.secondary.remoteRoot : '',
  /** Port of the second server, for the two-host cases. Empty when unavailable. */
  GUI_E2E_SSH_PORT_2: fixture?.secondary ? String(fixture.secondary.port) : '',
  /**
   * The card `e2e-07` clicks for its post-preflight case. Empty when the key could not
   * be minted, which the spec reports as NOT_RUN with the reason rather than skipping
   * silently.
   */
  GUI_E2E_REJECTING_LABEL: fixture?.rejectingLabel ?? '',
  GUI_E2E_LIVE_MODEL: process.env.GUI_E2E_LIVE_MODEL ?? '',
  GUI_E2E_LIVE_MODEL_READY: liveModelReady ? '1' : '0',
  GUI_E2E_LIVE_MODEL_PROFILE_ID: liveModelProfileId,
  GUI_E2E_LIVE_MODEL_VAULT_PASSWORD: liveModelVaultPassword,
})

if (fixture !== null) {
  /*
   * The control channel and the proxy are separate from the daemon: `stop()` closes the
   * sshd, and neither of these would be released by it. A leaked listener on a random
   * loopback port is small but permanent for the rest of this process's life, and the
   * proxy would hold its upstream socket open.
   */
  if (fixture.control) {
    await new Promise(resolve => fixture.control.close(resolve))
    fixture.control = null
  }
  if (fixture.gated) {
    await fixture.gated.close()
    fixture.gated = null
  }
  await fixture.stop()
  log('stopped the ssh fixture')
}

if (!run.ok && run.error) {
  // A failed spawn is not a failed test. Say so, keep the profile for inspection,
  // and do not claim any case ran.
  console.error(describeFailure('wdio', run))
  console.error(
    `[gui-e2e] the isolated profile was left at ${home} for inspection`,
  )
  process.exit(1)
}

// Summarise whatever the run left behind, then clean the throwaway profile.
const summary = {
  ranAt: new Date().toISOString(),
  platform: {
    platform: process.platform,
    arch: process.arch,
    release: os.release(),
  },
  binary: { path: path.relative(ROOT, binary) },
  runtimePreflight: {
    result: 'PASS',
    sourceFingerprint,
    binarySha256,
    buildManifestSha256,
    buildManifestPath: path.relative(ROOT, manifestPath),
    buildManifestBuiltAt: buildManifest.builtAt ?? null,
  },
  isolatedProfile: { path: home, variables: Object.keys(profile) },
  // Recorded explicitly: a run with no SSH host cannot make the claims that need
  // one, and the summary has to say which run this was.
  sshFixture: fixture
    ? {
        started: true,
        port: fixture.port,
        /*
         * What the fixture could do, so a NOT_RUN is attributable. Without this, four
         * reconnect cases on Windows recorded the same reason string four times and a
         * reader had to infer from the repetition that the cause was the platform rather
         * than the product.
         */
        capabilities: fixture.capabilities ?? null,
      }
    : {
        started: false,
        reason: fixtureSkipReason ?? 'disabled by --no-ssh-fixture',
      },
  exitCode: run.status,
  verdict: run.ok ? 'PASS' : 'FAIL',
}
writeFileSync(
  path.join(ROOT, 'e2e/gui/artifacts/run-summary.json'),
  `${JSON.stringify(summary, null, 2)}\n`,
)

// The isolated profile is disposable by construction; removing it keeps a
// developer's tmp from filling with databases after a few hundred runs. On
// Windows a locked SQLite file can make the removal fail — that is reported but
// does not change the test verdict.
if (process.env.GUI_E2E_KEEP_PROFILE === '1') {
  log(`profile kept at ${home} (GUI_E2E_KEEP_PROFILE=1)`)
} else {
  try {
    rmSync(home, { recursive: true, force: true })
  } catch (error) {
    console.warn(`[gui-e2e] could not remove ${home}: ${error.message}`)
  }
}

log(`finished with exit ${run.status}`)
process.exit(run.ok ? 0 : (run.status ?? 1))
