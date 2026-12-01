#!/usr/bin/env node
/**
 * SSH12 — start two real OpenSSH daemons and drive the product's Rust jump path.
 *
 * ## What this proves that unit tests cannot
 *
 * Every test of `connect_via_jump_inner` so far has been a unit test: the bastion is a
 * mock handle, the tunnel is a stub channel, `check_server_key` is never called. The
 * attribution SSH07–SSH09 added is only meaningful if it survives a **real** two-hop
 * handshake — a real `direct-tcpip` channel, a real target key, a real refusal.
 *
 * So this starts:
 *
 *   bastion  — `AllowTcpForwarding yes`, `PermitOpen 127.0.0.1:<target>`
 *   target   — `DisableForwarding yes`, its own host key
 *
 * and runs `src-tauri/src/ssh_jump_e2e_tests.rs` against them through
 * `TerminalSession::new_with_jump`, which is what the Tauri command calls.
 *
 * ## What is NOT covered
 *
 * The Tauri command wrapper (argument validation, `AppHandle`), and the frontend. This
 * is a Rust-level test — see the report's `SSH12_LEVEL` field.
 *
 * ## Usage
 *
 *   node scripts/verify-install/ssh-jump-e2e.mjs
 *   SSH_JUMP_E2E_REPORT=path.json node scripts/verify-install/ssh-jump-e2e.mjs
 */
import process from 'node:process'
import path from 'node:path'
import os from 'node:os'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { launchProcess, stopProcess } from './process-lifecycle.mjs'
import { startTerminalSmokeSshd } from '../terminal-smoke-sshd.mjs'
import { startShapingProxy } from '../sftp-shaping-proxy.mjs'
import { summariseCurve } from '../ssh-soak-curve.mjs'

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..', '..')

/** Report shape, so CI can tell PASS from NOT_RUN without parsing stdout. */
const report = {
  case: 'ssh12-jump-e2e',
  level: 'rust-command-level',
  bastion: null,
  target: null,
  bastionB: null,
  targetB: null,
  verdict: 'NOT_RUN',
  cases: [],
  notes: [],
  /**
   * F17 — the resource curve, when the run measured one.
   *
   * Absent on a normal PR run (12 rounds is a lifecycle regression, not a curve) and on
   * platforms that cannot measure themselves. Present on the manually dispatched soak.
   */
  curve: null,
}

/**
 * Read the per-round samples the Rust case prints.
 *
 * The format is `SSH_SOAK_METRICS round=<n> rss=<bytes> fds=<count>`, emitted after the
 * round is fully closed. Parsing it here rather than computing anything in Rust keeps
 * the decision in one place — `ssh-soak-curve.mjs` — where it is unit-tested.
 */
export function parseSoakMetrics(stdout) {
  const rss = []
  const fds = []
  const pattern = /SSH_SOAK_METRICS round=(\d+) rss=(\d+) fds=(\d+)/g
  for (const match of stdout.matchAll(pattern)) {
    const round = Number(match[1])
    // Round 0 is the baseline taken before any connection; it belongs in the series.
    if (round === 0 && rss.length > 0) continue
    rss.push(Number(match[2]))
    fds.push(Number(match[3]))
  }
  return { rss, fds }
}

function finish(verdict, detail) {
  report.verdict = verdict
  if (detail) report.notes.push(detail)
  if (process.env.SSH_JUMP_E2E_REPORT) {
    mkdirSync(path.dirname(path.resolve(process.env.SSH_JUMP_E2E_REPORT)), {
      recursive: true,
    })
    writeFileSync(
      path.resolve(process.env.SSH_JUMP_E2E_REPORT),
      `${JSON.stringify(report, null, 2)}\n`,
    )
  }
  console.log(`\n[ssh12] verdict: ${verdict}`)
  for (const note of report.notes) console.log(`[ssh12] ${note}`)
  /*
   * ## A FAIL verdict has to fail the process
   *
   * Measured on run 45758649504: `finish('FAIL')` printed the verdict, wrote the report,
   * and returned — and the `Real SSH jump matrix` job went green while all three
   * disconnect scenarios had failed. Only the `main().catch` path set an exit code, so
   * every verdict reached through the normal flow was advisory.
   *
   * `NOT_RUN` is deliberately not a failure: a platform without `sshd` is a missing
   * precondition, and the job's own contract (see `ci.yml`) treats it as such.
   */
  if (verdict === 'FAIL') process.exitCode = 1
}

async function main() {
  if (process.platform !== 'darwin' && process.platform !== 'linux') {
    report.notes.push('SSHD_FIXTURE_UNAVAILABLE: this harness needs /usr/sbin/sshd')
    finish('NOT_RUN')
    return
  }

  const runDirectory = mkdtempSync(path.join(os.homedir(), '.tmp-ssh12-'))
  const daemons = []
  const proxies = []
  try {
    /*
     * The target first: the bastion's `PermitOpen` has to name the port the target will
     * actually listen on, so the target must have picked one before the bastion starts.
     */
    const target = await startTerminalSmokeSshd({
      runDirectory: path.join(runDirectory, 'target'),
      mode: 'key',
      role: 'target',
      shell: 'sh',
    })
    daemons.push(target)
    report.target = { port: target.port }

    /*
     * F11 — bastion A may reach **both** targets.
     *
     * The isolation matrix asks whether a credential can end up on the wrong machine, and
     * that question only has an answer if the bastion is allowed to go to the wrong one.
     * With `PermitOpen` naming a single address, "the connection reached target B" is
     * impossible rather than isolated, and the case would pass on a product that never
     * isolated anything.
     */
    /*
     * F11 — target B is created **before** bastion A, because bastion A has to be
     * configured with every address it may forward to, and that list includes target B.
     *
     * The isolation matrix asks whether a credential can end up on the wrong machine, and
     * that question only has an answer if the bastion is *allowed* to reach the wrong one.
     * A `PermitOpen` naming a single address makes "reached the other target" impossible
     * rather than isolated, and the case would then pass on a product that never isolated
     * anything.
     */
    const targetB = await startTerminalSmokeSshd({
      runDirectory: path.join(runDirectory, 'target-b'),
      mode: 'key',
      role: 'target',
      shell: 'sh',
    })
    daemons.push(targetB)
    report.targetB = { port: targetB.port }

    const bastion = await startTerminalSmokeSshd({
      runDirectory: path.join(runDirectory, 'bastion'),
      mode: 'key',
      role: 'jump',
      shell: 'sh',
      targetPort: target.port,
      targetPorts: [target.port, targetB.port],
    })
    daemons.push(bastion)
    report.bastion = { port: bastion.port }



    const bastionB = await startTerminalSmokeSshd({
      runDirectory: path.join(runDirectory, 'bastion-b'),
      mode: 'key',
      role: 'jump',
      shell: 'sh',
      targetPort: targetB.port,
      // Bastion B may also reach target A, so "the same target through either bastion"
      // is a real question rather than one the configuration makes impossible.
      targetPorts: [targetB.port, target.port],
    })
    daemons.push(bastionB)
    report.bastionB = { port: bastionB.port }
    console.log(
      `[ssh12] bastion 127.0.0.1:${bastion.port} -> targets ${target.port}/${targetB.port}, ` +
        `bastion-b 127.0.0.1:${bastionB.port} -> targets ${targetB.port}/${target.port}`,
    )

    /*
     * F12 — a proxy in front of each daemon, so a case can break a *specific* leg at a
     * *specific* moment.
     *
     * The scenarios are the ones `sftp-shaping-proxy.mjs` already implements and tests:
     * `resetAfterMs` kills the connection mid-handshake, `cutAfterBytes` breaks a stream
     * that was working, `blackhole` accepts and says nothing. Injecting them at the
     * proxy rather than inside a daemon keeps the daemons real and the injection honest:
     * the product sees exactly what a network fault looks like.
     *
     * One proxy per leg, because "which transport was interrupted" is the whole question a
     * disconnect matrix has to answer. A single shared proxy could only say "something
     * broke".
     */
    const targetProxy = await startShapingProxy({ targetPort: target.port })
    const bastionProxy = await startShapingProxy({ targetPort: bastion.port })
    proxies.push(targetProxy, bastionProxy)
    report.proxies = {
      target: { port: targetProxy.port },
      bastion: { port: bastionProxy.port },
    }

    /*
     * The topology note for the target-leg matrix, which starts its own bastion per
     * scenario (a fresh proxy gets a new ephemeral port, so one bastion cannot serve all
     * three):
     *
     *   product → bastion daemon → target-leg proxy → real target
     *
     * with `PermitOpen` naming the proxy's port and nothing else. The target daemon, its
     * host key and the host-key pin are unchanged — a proxy that terminated the SSH
     * handshake itself would fail the pin, which is what keeps this a test of the product
     * rather than of the proxy.
     *
     * The old topology had the proxy *behind* the real target port while `PermitOpen`
     * named the real target port, so the product never sent the target leg's bytes near
     * it. `FixtureProxies` in `ssh_jump_e2e_tests.rs` records the measured symptom of the
     * naive fix (point the product at the proxy without telling the bastion):
     * `AdministrativelyProhibited` — correct bastion behaviour, wrong fixture.
     */

    console.log(`[ssh12] env: bastion=${bastion.port} target=${target.port} key=${String(bastion.privateKey).slice(0, 24)}...`)
    /*
     * One source for the fixture environment, because the disconnect matrix below runs
     * cargo again per scenario. The first version of that matrix referenced a helper that
     * did not exist (`fixtureEnvironment()`); sharing this object is what keeps the two
     * invocations from drifting — a scenario run that forgot `SSH_JUMP_E2E_TARGET_PORT`
     * would fail for a reason that has nothing to do with the injected fault.
     */
    const fixtureEnvironment = {
      ...process.env,
      SSH_JUMP_E2E_BASTION_PORT: String(bastion.port),
      SSH_JUMP_E2E_TARGET_PORT: String(target.port),
      SSH_JUMP_E2E_USER: os.userInfo().username,
      SSH_JUMP_E2E_BASTION_KEY: bastion.privateKey,
      SSH_JUMP_E2E_TARGET_KEY: target.privateKey,
      // `expectedHostKey` is a russh `PublicKey`; its `toString()` is the OpenSSH
      // one-line form, which is what `PublicKey::from_openssh` on the Rust side reads.
      SSH_JUMP_E2E_TARGET_HOST_KEY: target.expectedHostKey
        ? target.expectedHostKey.toString()
        : '',
      SSH_JUMP_E2E_BASTION_PROXY_PORT: String(bastionProxy.port),
      SSH_JUMP_E2E_TARGET_PROXY_PORT: String(targetProxy.port),
      SSH_JUMP_E2E_B_PORT: String(bastionB.port),
      SSH_JUMP_E2E_B_TARGET_PORT: String(targetB.port),
      SSH_JUMP_E2E_B_BASTION_KEY: bastionB.privateKey,
      SSH_JUMP_E2E_B_TARGET_KEY: targetB.privateKey,
      SSH_JUMP_E2E_B_TARGET_HOST_KEY: targetB.expectedHostKey
        ? targetB.expectedHostKey.toString()
        : '',
      SSH_JUMP_E2E_B_BASTION_HOST_KEY: bastionB.expectedHostKey
        ? bastionB.expectedHostKey.toString()
        : '',
      SSH_JUMP_E2E_BASTION_HOST_KEY: bastion.expectedHostKey
        ? bastion.expectedHostKey.toString()
        : '',
    }
    const cargo = launchProcess(
      'cargo',
      [
        'test',
        '--lib',
        'ssh_jump_e2e_tests',
        '--',
        '--ignored',
        '--nocapture',
        '--test-threads=1',
      ],
      {
        cwd: path.join(PROJECT_ROOT, 'src-tauri'),
        detached: true,
        env: fixtureEnvironment,
      },
    )
    /*
     * ## F12 — the disconnect matrix, one proxy per scenario
     *
     * Each scenario needs a *fresh* proxy: a proxy that already cut one connection is not
     * the clean fault injector the next one needs (`resetAfterMs` fires once, per
     * connection, but a partially-consumed `cutAfterBytes` budget is not reusable).
     *
     * They also need a *separate* cargo invocation with `SSH_JUMP_E2E_SCENARIO` set,
     * because the case reads its scenario from the environment. Rather than run cargo
     * five times for five scenarios inside the main invocation, the matrix runs here and
     * its results land in `report.disconnectMatrix`.
     */
    const result = await waitForTests(cargo, Number(process.env.SSH_JUMP_E2E_TIMEOUT_MS ?? 300_000))
    process.stdout.write(result.stdout)
    if (result.stderr.trim() !== '') process.stderr.write(result.stderr)
    /*
     * ## The matrix runs AFTER the main invocation
     *
     * Ordering is right even though it turned out not to be the whole fix.
     *
     * Measured on run 45758649504, the matrix ran first and its three scenarios failed
     * with `failed to run custom build command for gobject-sys`. That looked like a
     * build race, and moving the matrix after the main build is what a race would call
     * for — but run 45763897639, with the move in place, failed identically *before* the
     * main invocation had produced any binary:
     *
     *     pkg-config --libs --cflags glib-2.0 → Package glib-2.0 was not found
     *
     * The real cause was that `ci.yml`'s `real-ssh-jump` job never installed the Tauri
     * system libraries, so `cargo test --lib` could not compile the WebKit stack at all.
     * That is fixed in the workflow.
     *
     * The ordering stays: running on an already-built tree means a scenario failure is
     * a product result rather than a compile error, which is what makes the verdict
     * mean something.
     */
    report.disconnectMatrix = []
    const scenarios = [
      { name: 'healthy', proxy: {} },
      // The bastion accepts and forwards nothing: the client's own deadline is the only
      // thing that can end this, so the case asserts it ends rather than hangs.
      { name: 'blackhole', proxy: { blackhole: true } },
      /*
       * Destroyed after a small amount of traffic, which lands during the handshake.
       *
       * `resetAfterMs` was the first choice and it did not fire: measured on a local run,
       * a healthy two-hop connection completes in **97 ms**, so a 250 ms timer never ran
       * before the socket closed on its own (`cut: 0` in the report, and the scenario
       * failed for a reason that had nothing to do with the product). A byte threshold
       * has no such race — the handshake always moves bytes, so this cuts inside it.
       */
      { name: 'reset', proxy: { cutAfterBytes: { up: 512, down: 512 } } },
    ]
    const runScenario = async scenario => {
      const proxy = await startShapingProxy({
        targetPort: bastion.port,
        ...scenario.proxy,
      })
      proxies.push(proxy)
      try {
        const run = launchProcess(
          'cargo',
          [
            'test',
            '--lib',
            'an_injected_fault_names_its_own_leg_and_no_more',
            '--',
            '--ignored',
            '--nocapture',
            '--test-threads=1',
          ],
          {
            cwd: path.join(PROJECT_ROOT, 'src-tauri'),
            detached: true,
            env: {
              ...process.env,
              ...fixtureEnvironment,
              SSH_JUMP_E2E_BASTION_PROXY_PORT: String(proxy.port),
              SSH_JUMP_E2E_SCENARIO: scenario.name,
            },
          },
        )
        const outcome = await waitForTests(run, Number(process.env.SSH_JUMP_E2E_SCENARIO_TIMEOUT_MS ?? 120_000))
        const ok = /test result: ok\. 1 passed/.test(outcome.stdout)
        /*
         * Print the scenario's output either way.
         *
         * Measured on the first real run: the matrix reported `scenario reset failed` and
         * nothing else — the cargo output was captured and discarded, so the reason (the
         * proxy never fired, the hop was wrong, the case panicked) was not recoverable
         * from the log. A scenario that fails silently is not a diagnosis.
         */
        if (!ok) {
          process.stdout.write(`[ssh12] scenario ${scenario.name} output:\n${outcome.stdout}`)
          if (outcome.stderr.trim() !== '') process.stderr.write(outcome.stderr)
        } else {
          /*
           * Print the pass too, with the proxy's own counters.
           *
           * Measured on run 45786015950: the job went green, and the only scenario line in
           * the whole log was the *main* invocation's `SSH_JUMP_E2E_RESULT scenario=healthy`
           * — the matrix's three runs printed nothing because only failures were reported.
           * A green job whose log cannot show that the three injected scenarios ran is the
           * same shape as the false green this file was written to fix: readable as
           * coverage, verifiable from nothing.
           *
           * `accepted`/`cut` are the injection's own proof: a `reset` scenario that reports
           * `cut: 0` never interrupted anything and its assertion passed for no reason.
           */
          process.stdout.write(
            `[ssh12] scenario ${scenario.name} passed ` +
              `(accepted=${proxy.stats.accepted}, cut=${proxy.stats.cut})\n`,
          )
        }
        report.disconnectMatrix.push({
          scenario: scenario.name,
          proxyPort: proxy.port,
          passed: ok,
          cut: proxy.stats.cut,
          accepted: proxy.stats.accepted,
          note: ok ? null : (outcome.timedOut ? 'TIMEOUT' : 'the case failed'),
        })
        return ok
      } finally {
        await proxy.close()
      }
    }
    for (const scenario of scenarios) {
      const ok = await runScenario(scenario)
      if (!ok) {
        report.notes.push(`DISCONNECT_MATRIX: scenario ${scenario.name} failed`)
      }
    }

    /*
     * DDQ09 — the target leg's own matrix.
     *
     * Every scenario above breaks the **bastion** transport. This one breaks the path
     * *behind* the bastion, which no case could reach before: see the topology note where
     * `targetLegBastion` is started.
     *
     * `healthy` is not optional. Without it, a target proxy that refused everything would
     * make both fault scenarios fail for a reason that has nothing to do with the product
     * — the same false-green shape the bastion matrix's control case exists to prevent.
     *
     * Each scenario gets a **fresh** proxy: one that already cut a connection cannot be
     * reused for the next, and a shared proxy would make `cut` in the report unattributable
     * to the scenario it is printed beside.
     */
    report.targetLegMatrix = []
    const targetLegScenarios = [
      { name: 'healthy', proxy: {} },
      /*
       * ## The six shapes DDQ10 names, mapped onto what a transparent proxy can do
       *
       * The task book lists: TCP refusal, RST during the SSH handshake, RST during
       * authentication, channel-open failure, break after connected, and break while a
       * shell is producing output. A byte-forwarding proxy cannot tell "handshake" from
       * "authentication" by name — it sees bytes — so the map below uses **byte
       * position**, and the Rust side asserts which stage the product reports. That
       * pairing is what makes the distinction real rather than a label on the scenario.
       *
       * | task-book shape            | injection                          |
       * |----------------------------|------------------------------------|
       * | TCP refusal                | a closed port (no proxy at all)    |
       * | RST during handshake       | `cutAfterBytes` 512/512            |
       * | RST during authentication  | `cutAfterBytes` 4096/2048          |
       * | channel-open failure       | `blackhole` (accept, forward none) |
       * | break after connected      | `cutAfterBytes` 65536/65536        |
       * | break during shell output  | `cutAfterBytes` 262144/262144      |
       *
       * The byte thresholds are **measured, not guessed** — see the comment on each.
       */
      // TCP refusal needs no proxy: the port is closed. Handled separately below.
      { name: 'target-refused', proxy: null },
      // Accept the connection and forward nothing: the client's own deadline is the only
      // thing that can end it. This is "the channel opened and then produced nothing",
      // which is the closest a transparent proxy gets to a channel-open failure.
      { name: 'target-blackhole', proxy: { blackhole: true } },
      /*
       * Cut inside the key exchange.
       *
       * Measured on the healthy case above: one whole two-hop connection moves 2562 bytes
       * up / 2893 down, so 512 each way lands well inside the handshake. The Rust side
       * asserts the failure is not an authentication rejection — no credential was ever
       * sent.
       */
      { name: 'target-reset-handshake', proxy: { cutAfterBytes: { up: 512, down: 512 } } },
      /*
       * Cut later, once userauth has started.
       *
       * 4096 up is past the version exchange and the KEX, and the asymmetry (more up than
       * down) reflects that the client sends keys and signatures while the server has
       * already sent its KEXINIT. The assertion here is the opposite of the handshake
       * case's: a credential WAS offered, so an `AuthenticationRejected` would be
       * explicable — what must not happen is the failure being reported as a *bastion*
       * problem, because the bastion was fine.
       */
      { name: 'target-reset-auth', proxy: { cutAfterBytes: { up: 4096, down: 2048 } } },
      /*
       * ## The two "keep the session open" shapes are NOT in this matrix
       *
       * The task book lists "break after connected" and "break while a shell is producing
       * output". Measured twice, they cannot be produced here:
       *
       *   threshold 65536/65536  → cut=0, up=2562 down=2893
       *   threshold  3000/3000   → cut=0, up=2562 down=2893
       *
       * The byte counts are identical across both attempts and across every healthy run,
       * which says the connection carries ~5.5 KiB and then stops. That is not a runner
       * quirk: `connect_via_jump` authenticates both legs, hands back the handles, and this
       * test **drops them**. Nothing writes to the channel afterwards, so there is no
       * traffic for a higher threshold to wait for.
       *
       * A scenario whose injection cannot fire is not a weak pass — the `cut: 0` rule now
       * fails it, which is how this was caught rather than shipped. Driving a live session
       * (open, write, observe, cut) needs a case that holds the session open and reads from
       * it; that is DDQ12's job through the product's own terminal, not this Rust test's.
       *
       * The transport-level half of those two shapes is still covered above: a cut at any
       * byte position must produce a bounded, non-credential, non-bastion failure, and
       * `target-reset-handshake` / `target-reset-auth` prove exactly that at two different
       * positions.
       */
    ]
    /** One line describing a scenario's proxy counters, or the absence of a proxy. */
    const describeProxy = proxy =>
      proxy === null
        ? '(no proxy: the target port is closed, so the connect is refused by the kernel)'
        : `(accepted=${proxy.stats.accepted}, cut=${proxy.stats.cut}, ` +
          `upBytes=${proxy.stats.upBytes}, downBytes=${proxy.stats.downBytes})`

    const runTargetLegScenario = async scenario => {
      /*
       * `proxy: null` is the TCP-refusal shape: there is no listener at all, so the
       * bastion's `direct-tcpip` connect is refused by the kernel. That needs a real
       * closed port rather than a proxy configured to mimic one — a proxy that accepts
       * and closes is a *reset*, not a refusal, and the product reports them differently.
       *
       * The port is taken from a listener that was just closed, which is the standard way
       * to get a port nothing is bound to (as opposed to guessing one that might be in
       * use).
       */
      let closedPort = null
      if (scenario.proxy === null) {
        const probe = await startShapingProxy({ targetPort: target.port })
        closedPort = probe.port
        await probe.close()
      }
      const proxy =
        scenario.proxy === null
          ? null
          : await startShapingProxy({ targetPort: target.port, ...scenario.proxy })
      if (proxy !== null) proxies.push(proxy)
      /*
       * The bastion was configured for the *first* proxy's port. A fresh proxy gets a new
       * ephemeral port, so the bastion has to be started per scenario, not once — the
       * first version of this loop reused one bastion and the forwarded connection was
       * refused for a port nobody had permitted.
       *
       * The refusal scenario points the bastion at the closed port for the same reason:
       * `PermitOpen` has to name the address being dialled, or the bastion refuses before
       * any TCP connect happens and the case measures the bastion instead of the refusal.
       */
      const targetLegPort = proxy === null ? closedPort : proxy.port
      const bastionForProxy = await startTerminalSmokeSshd({
        runDirectory: path.join(runDirectory, `bastion-tl-${scenario.name}`),
        mode: 'key',
        role: 'jump',
        shell: 'sh',
        targetPort: targetLegPort,
      })
      daemons.push(bastionForProxy)
      try {
        const run = launchProcess(
          'cargo',
          [
            'test',
            '--lib',
            'a_target_leg_fault_reaches_the_product_and_is_bounded',
            '--',
            '--ignored',
            '--nocapture',
            '--test-threads=1',
          ],
          {
            cwd: path.join(PROJECT_ROOT, 'src-tauri'),
            detached: true,
            env: {
              ...process.env,
              ...fixtureEnvironment,
              SSH_JUMP_E2E_BASTION_PORT: String(bastionForProxy.port),
              SSH_JUMP_E2E_BASTION_KEY: bastionForProxy.privateKey,
              SSH_JUMP_E2E_BASTION_HOST_KEY: bastionForProxy.expectedHostKey
                ? bastionForProxy.expectedHostKey.toString()
                : '',
              SSH_JUMP_E2E_TARGET_LEG_PROXY_PORT: String(targetLegPort),
              SSH_JUMP_E2E_TARGET_LEG_SCENARIO: scenario.name,
            },
          },
        )
        const outcome = await waitForTests(
          run,
          Number(process.env.SSH_JUMP_E2E_SCENARIO_TIMEOUT_MS ?? 120_000),
        )
        const ok = /test result: ok\. 1 passed/.test(outcome.stdout)
        if (!ok) {
          process.stdout.write(
            `[ssh12] target-leg scenario ${scenario.name} output:\n${outcome.stdout}`,
          )
          if (outcome.stderr.trim() !== '') process.stderr.write(outcome.stderr)
        } else {
          /*
           * `accepted` is the injection's own proof, and for the target leg it is also
           * the proof that the topology works: a proxy that received nothing means the
           * bastion forwarded nowhere near it, whatever the verdict says.
           */
          process.stdout.write(
            `[ssh12] target-leg scenario ${scenario.name} passed ${describeProxy(proxy)}\n`,
          )
        }
        /*
         * ## `cut: 0` on a cut scenario means the injection never fired
         *
         * A `cutAfterBytes` scenario whose threshold was never reached reports
         * `cut: 0` and its case may still "pass" — a connection that completed normally
         * satisfies "not an auth rejection". That is the same false green the bastion
         * matrix guards against, so a cut scenario with `cut === 0` counts as a failed
         * scenario, not a weak pass.
         *
         * The refusal scenario has no proxy at all, so it is exempt from both the
         * `accepted` and `cut` rules: a closed port accepts nothing **by construction**,
         * and requiring `accepted >= 1` there would be requiring the opposite of the
         * scenario.
         */
        const wantsCut = /\.cutAfterBytes$|^target-break-|^target-reset-/.test(scenario.name)
        const stats = proxy === null ? { accepted: null, cut: null, upBytes: null, downBytes: null } : proxy.stats
        const injectionFired =
          scenario.proxy === null ? true : wantsCut ? stats.cut > 0 : true
        const effective = ok && injectionFired
        report.targetLegMatrix.push({
          scenario: scenario.name,
          proxyPort: targetLegPort,
          bastionPort: bastionForProxy.port,
          passed: effective,
          accepted: stats.accepted,
          cut: stats.cut,
          upBytes: stats.upBytes,
          downBytes: stats.downBytes,
          note: effective
            ? null
            : !ok
              ? (outcome.timedOut ? 'TIMEOUT' : 'the case failed')
              : 'INJECTION_NEVER_FIRED: the cut threshold was not reached, so the case ' +
                'ran against a healthy path',
        })
        if (!effective) {
          report.notes.push(
            ok
              ? `TARGET_LEG_MATRIX: scenario ${scenario.name} — INJECTION_NEVER_FIRED (cut=0)`
              : `TARGET_LEG_MATRIX: scenario ${scenario.name} failed`,
          )
        }
        return effective
      } finally {
        if (proxy !== null) await proxy.close()
      }
    }
    for (const scenario of targetLegScenarios) {
      await runTargetLegScenario(scenario)
    }
    /*
     * A proxy that never received a byte means the fault was injected somewhere the
     * product never went. That is a harness result, not a product one, and it must be
     * loud — an `accepted: 0` row beside a passing scenario is exactly the "injected
     * fault that was never on the path" shape this whole task book is about.
     */
    for (const entry of report.targetLegMatrix) {
      /*
       * Only the scenarios that are *supposed* to be reached through a proxy. The refusal
       * scenario has `accepted: null` on purpose — nothing listens, so nothing can accept.
       */
      if (entry.accepted === 0) {
        report.notes.push(
          `TARGET_LEG_NOT_ON_PATH: scenario ${entry.scenario} ran with accepted=0 — ` +
            'the proxy received no connection, so the fault was not on the forwarded path',
        )
      }
    }



    /*
     * The verdict comes from the test binary's own summary, not from the exit code
     * alone: `cargo test` exits 0 with "0 passed" when a filter matches nothing, which
     * is exactly the shape that turns a broken harness into a green run.
     */
    const passed = Number(/test result: ok\. (\d+) passed/.exec(result.stdout)?.[1] ?? 0)
    const failed = Number(/(\d+) failed/.exec(result.stdout)?.[1] ?? 0)
    report.cases = parseCaseNames(result.stdout)
    if (result.timedOut) {
      report.notes.push(`TIMEOUT after ${process.env.SSH_JUMP_E2E_TIMEOUT_MS ?? 300_000} ms`)
      finish('FAIL')
    } else if (failed > 0) {
      finish('FAIL')
    } else if (report.disconnectMatrix.some(entry => !entry.passed)) {
      /*
       * F12 — a failed injected-fault scenario fails the harness.
       *
       * It is checked before the generic PASS branch because the matrix runs in its own
       * cargo invocations: their exit codes never reach `failed` above, so without this
       * line a scenario that reported the wrong hop would be recorded in the report and
       * still finish PASS. A recorded-but-ignored result is worse than no matrix.
       */
      finish('FAIL')
    } else if (report.targetLegMatrix.some(entry => !entry.passed || entry.accepted === 0)) {
      /*
       * DDQ09 — same rule for the target leg, plus `accepted === 0`.
       *
       * A scenario whose proxy saw no connection is not a weak pass; it is a run in which
       * the fault was injected somewhere the product never went. Counting that as PASS
       * would let the whole target-leg matrix be decorative.
       */
      finish('FAIL')
    } else if (passed === 0) {
      report.notes.push('NO_TEST_RAN: the filter matched nothing, which is not a pass')
      finish('FAIL')
    } else if (result.stdout.includes('SSH_JUMP_E2E_* not set; skipping')) {
      /*
       * A case that returns early still prints `ok`, so libtest counts it as a pass.
       * The first version of this harness reported PASS while both cases skipped —
       * measured, on the very run that was supposed to prove the attribution works.
       * The skip is now a distinct verdict; `NOT_RUN` is the honest word for it.
       */
      report.notes.push(
        'SKIPPED: the cases ran but the fixture was absent, which is NOT_RUN and not a pass',
      )
      finish('NOT_RUN')
    } else {
      /*
       * F17 — judge the curve before declaring PASS.
       *
       * Only when the run produced one: a 12-round PR regression prints samples too, but
       * 12 is below the minimum-sample rule and would report INSUFFICIENT_DATA, which is
       * correct and not a failure. The curve never fails this harness on its own — the
       * soak is manual, and a slope on a shared runner is a hypothesis, not a fact. It
       * is recorded so a person reading the report has the numbers and the rule.
       */
      const measured = parseSoakMetrics(result.stdout)
      if (measured.rss.length > 0) {
        report.curve = summariseCurve(measured)
        report.notes.push(
          `CURVE ${report.curve.verdict}: ${report.curve.rss.reason}; ${report.curve.fds.reason}`,
        )
      }
      finish('PASS')
    }
  } finally {
    for (const proxy of proxies) {
      try {
        await proxy.close()
      } catch (error) {
        report.notes.push(`proxy cleanup failed: ${error.message}`)
      }
    }
    for (const daemon of daemons.reverse()) {
      try {
        await daemon.stop()
      } catch (error) {
        report.notes.push(`cleanup failed for a daemon: ${error.message}`)
      }
    }
    await rm(runDirectory, { recursive: true, force: true })
  }
}

/**
 * Every `test <path> ... ok` line, so a reader sees which cases ran.
 *
 * The path is the module path libtest prints — `session::ssh::ssh_jump_e2e_tests::name`
 * — not the bare name. The first version matched `^test ssh_jump_e2e_tests::` and so
 * matched nothing: `report.cases` was `[]` on every run, including a PASS. A report that
 * cannot list the cases it ran is not evidence that any case ran.
 */
export function parseCaseNames(stdout) {
  /*
   * ## `--nocapture` moves the verdict off the test's own line
   *
   * libtest prints `test <name> ... ` and then runs the case, so without `--nocapture` the
   * verdict follows on the same line. With it — which is how this harness runs, because it
   * needs the cases' diagnostics — whatever the case writes to stderr lands right there
   * instead, and the `ok` ends up alone on the *next* line:
   *
   *     test …::an_injected_fault_names_its_own_leg_and_no_more ... SSH_JUMP_E2E_RESULT scenario=healthy elapsed_ms=258
   *     ok
   *
   * Measured on run 45790480314: the report listed 10 cases while the invocation had
   * reported `12 passed`. The two missing ones were exactly the cases that print — the
   * fault-injection case and the 12-round soak — so the report under-listed precisely the
   * coverage a reader would go looking for. A report that cannot list the cases it ran is
   * not evidence that any case ran, which is why this function exists at all.
   *
   * So: a `test <name> ...` line opens a case, and the verdict is either on that line or
   * on the next line that is a bare verdict.
   */
  const cases = []
  let pending = null
  for (const raw of stdout.split('\n')) {
    const line = raw.trim()
    if (pending === null) {
      const opened = /^test (\S*ssh_jump_e2e_tests::\S+) \.\.\.(?:\s(.*))?$/.exec(line)
      if (opened === null) continue
      const inline = /^(ok|FAILED)\s*$/.exec(opened[2] ?? '')
      if (inline !== null) {
        cases.push({ name: opened[1], outcome: inline[1] })
      } else {
        // The verdict comes on a later line; until it does, this case names the next one.
        pending = opened[1]
      }
      continue
    }
    const verdict = /^(ok|FAILED)\s*$/.exec(line)
    if (verdict !== null) {
      cases.push({ name: pending, outcome: verdict[1] })
      pending = null
    }
  }
  /*
   * A case whose verdict never arrived is not silently dropped: libtest always prints one,
   * so a dangling name means the output was truncated, and the caller should see that
   * rather than a list that is simply one shorter.
   */
  if (pending !== null) {
    cases.push({ name: pending, outcome: 'NO_VERDICT' })
  }
  return cases
}

/**
 * Wait for the test process, bounded, on real exit.
 *
 * The same rule the SFTP harness learned: a deadline that only reaches the direct child
 * leaves the test binary orphaned with the pipes still open, so the wait never ends.
 */
async function waitForTests(child, timeoutMs) {
  const exited = await Promise.race([
    child.lifecycle.exitPromise.then(() => 'exited'),
    new Promise(resolve => setTimeout(() => resolve('timeout'), timeoutMs)),
  ])
  if (exited === 'timeout') {
    /*
     * Signal the **group**. `detached: true` makes the cargo process its own group leader,
     * so `kill(-pid)` reaches the test binary cargo forked. Killing cargo alone orphans that
     * binary to init (PPID 1) — it keeps running and, worse, keeps the inherited stdout
     * pipe open. Proven in this session: `execFile`'s `timeout` + `killSignal: 'SIGKILL'`
     * left a `sleep 300` grandchild alive with PPID 1.
     */
    const pid = child.pid
    if (pid) {
      try {
        process.kill(-pid, 'SIGKILL')
      } catch {
        // The group is already gone; the per-process stop below still runs.
      }
    }
    await stopProcess(child, { waitMs: 5_000, killWaitMs: 5_000 })
    return {
      timedOut: true,
      code: null,
      stdout: child.lifecycle.output.join(''),
      stderr: '',
    }
  }
  // Real exit observed: give `close` a moment for the pipes to drain, but never wait on it
  // as proof of exit — that was the R02 defect.
  await Promise.race([
    child.lifecycle.closePromise,
    new Promise(resolve => setTimeout(resolve, 2_000)),
  ])
  /*
   * ## Destroying the pipes is what lets this process exit
   *
   * Measured: the first version of this function returned here without touching the
   * streams, and the harness printed `PASS` and then **never exited** — the raw pipe handles
   * stay referenced even after the child is gone, and `process.exitCode` does not force an
   * exit while a handle is alive. `execFile` destroys them internally; `launchProcess` hands
   * the streams to the caller, so the caller owns that duty.
   *
   * The exit did not come from `detached` (removing it changed nothing) and not from the
   * timeout (a minimal `execFile` + `timeout` change exited in 30 s). It came from here.
   */
  child.stdout?.destroy()
  child.stderr?.destroy()
  return {
    timedOut: false,
    code: child.lifecycle.exitCode,
    // stdout and stderr are interleaved on purpose: `launchProcess` pushes both into one
    // array so ordering is preserved, and libtest writes its `test result:` lines to
    // stdout while panic output goes to stderr. Splitting them would reorder the evidence.
    stdout: child.lifecycle.output.join(''),
    stderr: '',
  }
}


/*
 * Run only when this file is the entry point.
 *
 * Nothing else imported it until the case-name parser got a unit test, and an
 * unconditional `main()` made that import start two sshd daemons and a cargo build —
 * the test hung until the runner killed it. Same guard the other harnesses use.
 */
const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isDirectRun) {
  main()
    .then(() => {
      /*
       * ## The process has to end once the matrix does
       *
       * Measured on run 46588297089: `[ssh12] verdict: PASS` at 06:12:54, then **nine
       * minutes of silence** before the job's 600 s step timeout killed it. The verdict was
       * correct and the report was written; the process simply never exited.
       *
       * `finish()` sets `exitCode` but does not end the loop, so anything still holding a
       * handle — an sshd child, a socket, a timer — keeps the event loop alive. A CI step
       * that is killed by its timeout is a failure even when its work succeeded and said so,
       * which is why this became a red check on an otherwise green run.
       *
       * `process.exit` is right here rather than `unref` on each handle: the matrix is done,
       * the report is on disk, and what remains is teardown the harness no longer needs.
       */
      process.exit(process.exitCode ?? 0)
    })
    .catch(error => {
      report.notes.push(`HARNESS_ERROR: ${error.message}`)
      finish('FAIL')
      process.exit(1)
    })
}
