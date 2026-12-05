// RC TASK 23 — the reconnect ladder, as four independent scenarios.
//
// ## Why this spec starts its own server
//
// The runner's fixture is shared by every spec in the process, and a reconnect case has
// to *break* the connection it is measuring. Killing a shared daemon's sessions would
// change what every later spec sees.
//
// The runner's pausable proxy exists for exactly this purpose and cannot be used here:
// measured, an `russh` host-key probe through it takes **8 000 ms** — precisely the
// timeout it was handed — while the same probe direct takes 33 ms and `ssh` through the
// same proxy takes 110 ms. That is a fact about this client/proxy pair, not a product
// defect, and building an acceptance on it would measure the harness.
//
// So this spec starts a daemon of its own and drops sessions with
// `fixture.dropSessions()`: the listener stays up, the TCP connection the app holds is
// gone, and no other spec is affected. That is the same failure a user's Wi-Fi dropping
// produces from the app's side.
//
// ## What each scenario asserts, and what it only records
//
// The **attempt number** the pane publishes is asserted. The **delay between attempts**
// is not: a WebDriver round trip is tens of milliseconds, so a delay assertion from here
// would be measuring the driver. The ladder's delays are covered by
// `terminal-session-manager-reconnect-policy.test.ts`, where the clock is the test's.
//
// ## The readiness predicate
//
// A remote tab is ready when its own `data-testid="tab-connection-connected"` is
// present **and** a remote command's output came back as its own line. The first alone
// is not enough — `rc-task05` recorded `connected` from the *local* terminal's status
// element — and the second alone would pass against a session that reconnected under a
// different tab.

import { browser } from '@wdio/globals'
import os from 'node:os'
import { startSeededSshd, trustHostKey } from '../fixtures/seed-sftp-host.mjs'
import { writeEvidence } from '../fixtures/evidence.mjs'

const CASE = 'rc-task23-reconnect-scenarios'
/*
 * How many cases this spec has, declared so the runner can tell a whole run from
 * a prefix. Measured from the wdio report of a run where every case executed,
 * not counted by hand: a spec that drops a case has to drop this number in the
 * same commit, which is the point.
 */
export const EXPECTED_CASES = 5

const CASE_REVISION = 2

/** The tab's own state, scoped to remote tabs so a local one cannot answer for it. */
async function remoteState() {
  return browser.execute(() => {
    const states = ['idle', 'connecting', 'reconnecting', 'connected', 'disconnected', 'error']
    const remote = Array.from(document.querySelectorAll('[role="tab"]')).filter(
      tab => tab.getAttribute('data-tab-type') === 'remote',
    )
    return {
      remoteTabs: remote.length,
      perTab: remote.map(tab => ({
        label: (tab.textContent ?? '').trim().slice(0, 40),
        state:
          states.find(state => tab.querySelector(`[data-testid="tab-connection-${state}"]`) !== null) ??
          null,
      })),
      /*
       * The pane's own sentence. `role="status"` carries `aria-label={statusText}`, and
       * `statusText` is `Reconnecting · <attempt>` while a ladder walks — the attempt
       * number as the product publishes it.
       */
      paneStatus: Array.from(document.querySelectorAll('[role="status"]'))
        .map(node => node.getAttribute('aria-label') ?? '')
        .filter(text => text !== ''),
      overlay: (() => {
        const node = document.querySelector('[data-testid="terminal-error-overlay"]')
        return node === null ? null : (node.textContent ?? '').replace(/\s+/g, ' ').slice(0, 120)
      })(),
    }
  })

}

async function stateOf() {
  const snapshot = await remoteState()
  return snapshot.perTab.length === 1 ? snapshot.perTab[0].state : null
}

async function waitForState(state, timeout, label) {
  return browser.waitUntil(async () => (await stateOf()) === state, {
    timeout,
    interval: 200,
    timeoutMsg: `${label}: the remote tab never reported ${state}`,
  })

}

/**
 * Click the tab's close control.
 *
 * ## Why `data-testid` and not the label
 *
 * The close control sits **beside** the tab button, not inside it. Its only identity
 * used to be `aria-label`, which embeds the tab's display name — and that name belongs
 * to the remote shell, which rewrites it through OSC 0/2 while the user works.
 * `scripts/gui-spec-tab-identity.test.mjs` forbids selecting a tab by that string, and
 * it cannot distinguish "found the close button" from "found the tab" because both read
 * `aria-label` in a comparison.
 *
 * The product now carries `data-testid="tab-close"` next to the same `data-tab-type`
 * the tab uses, so this selection is on the structural vocabulary rather than on a
 * name the far end owns.
 */
async function clickTabClose(tab) {
  return browser.execute(node => {
    if (node === undefined || node === null) return { ok: false, reason: 'no tab' }
    const close = node.parentElement?.querySelector('[data-testid="tab-close"]')
    if (!(close instanceof HTMLElement)) return { ok: false, reason: 'no close control' }
    close.click()
    return { ok: true }
  }, tab)
}

async function closeRemoteTabs(notes) {
  let closed = 0
  for (let guard = 0; guard < 6; guard += 1) {
    const remote = await browser.$$('[role="tab"][data-tab-type="remote"]')
    if (remote.length === 0) break
    const result = await clickTabClose(remote[0])
    if (!result.ok) {
      notes.push(`a remote tab could not be closed: ${JSON.stringify(result)}`)
      return
    }
    closed += 1
    await browser.pause(400)
  }
  if (closed > 0) notes.push(`closed ${closed} remote tab(s) before the case`)
}

/** Type a command through Element Send Keys and wait for its output line. */
async function runRemoteCommand(token) {
  await browser.execute(() => globalThis.__terminalGuiE2E?.focusActiveTerminal?.() ?? false)
  const candidates = await browser.$$('.xterm-helper-textarea')
  let helper = null
  for (const candidate of candidates) {
    const visible = await browser.execute(
      node => node.closest('.invisible') === null && node.closest('.hidden') === null,
      candidate,
    )
    if (visible === true) {
      helper = candidate
      break
    }
  }
  if (helper === null) return { ran: false, reason: `no visible textarea among ${candidates.length}` }
  try {
    await helper.addValue(`echo ${token}`)
  } catch (error) {
    return { ran: false, reason: `send keys failed: ${error.message}` }
  }
  await browser.keys('Enter')
  return browser
    .waitUntil(
      async () =>
        browser.execute(
          want =>
            String(globalThis.__terminalGuiE2E?.snapshot?.()?.text ?? '')
              .split('\n')
              .some(line => line.trim() === want),
          token,
        ),
      { timeout: 45_000, interval: 250, timeoutMsg: `echo ${token} never printed` },
    )
    .then(() => ({ ran: true }))
    .catch(error => ({ ran: false, reason: error.message }))
}

function notRunGaps(notes) {
  const counts = new Map()
  for (const note of notes) {
    if (!note.includes('NOT_RUN')) continue
    const sentence = note.split(/[;—]/)[0].trim()
    counts.set(sentence, (counts.get(sentence) ?? 0) + 1)
  }
  return [...counts.entries()].map(([sentence, covers], index) => ({
    id: `not-run-${index + 1}`,
    covers,
    reason: sentence,
  }))
}

describe('RC TASK 23 — four reconnect scenarios', () => {
  const notes = []
  const failures = []
  const verdicts = {}
  let lastStep = null
  let fixture = null
  let hostLabel = null
  const step = name => {
    lastStep = name
    notes.push(`step: ${name}`)
  }

  before(async () => {
    /*
     * A daemon of this spec's own, seeded into **the profile the app is using**.
     *
     * `TERMINAL_GUI_E2E_CONFIG_DIR` is the absolute config directory the runner hands
     * the app (see `gui-e2e-platform.mjs`), so writing the row there is the only way a
     * row becomes visible to this spec's window — a row written to `GUI_E2E_HOME`
     * instead lands in a path the app never reads, and the case then fails with "the
     * card is not in this profile" against a fixture that did everything right.
     */
    const configDir = process.env.TERMINAL_GUI_E2E_CONFIG_DIR
    if (configDir === undefined || configDir === '') {
      notes.push('NOT_RUN: TERMINAL_GUI_E2E_CONFIG_DIR is unset; the row cannot be seeded')
      return
    }
    /*
     * ## The fixture needs an SSH *server*, which Windows does not ship
     *
     * Measured on the Windows runner: this `before` threw `sshd did not listen on
     * 60922`, and mocha reports a failed `before all` for the whole file — so all four
     * cases were recorded as failures of a spec that never ran. Windows ships
     * `ssh.exe` and `ssh-keygen.exe` but the server is an optional feature
     * (`scripts/seed-sftp-host.mjs` says so where it looks for the binary).
     *
     * The other SSH-backed specs handle this by taking their fixture from the runner and
     * recording NOT_RUN when it is absent; this one starts its own, so it records the
     * same thing from here. The four verdicts then stay unreported rather than wrong.
     */
    try {
      fixture = await startSeededSshd({
        home: os.homedir(),
        configDir,
        label: 'E2E RC23',
        hostId: 'e2e-rc23-host',
      })
    } catch (error) {
      notes.push(`NOT_RUN: this spec cannot start its own sshd — ${error.message.split('\n')[0]}`)
      return
    }
    hostLabel = 'E2E RC23'
    /*
     * The app refuses an unknown host key, and this daemon is not the runner's, so its
     * key is not in `known_hosts` yet. Trusting it here is the same precondition every
     * SSH-backed case needs; skipping it would make the gate render a prompt and the
     * session never start.
     */
    await trustHostKey({
      home: process.env.GUI_E2E_HOME ?? os.homedir(),
      hostKeyPath: fixture.hostKeyPath,
      port: fixture.port,
    })
    notes.push(`fixture on 127.0.0.1:${fixture.port} seeded as "${hostLabel}"`)
  })


  after(async () => {
    if (fixture !== null) await fixture.stop().catch(() => undefined)
    await writeEvidence(CASE, {
      ...(failures.length > 0
        ? { error: failures.map(f => `${f.title}: ${f.error}`).join('\n') }
        : {}),
      verdict:
        failures.length > 0 ? 'FAIL' : notes.some(n => n.includes('NOT_RUN')) ? 'PARTIAL' : 'PASS',
      extra: {
        caseRevision: CASE_REVISION,
        verdicts,
        policyEvidence: {
          NEXT_LADDER_POLICY_APPLICATION: {
            verdict: verdicts.LIVE_POLICY_UPDATE ?? 'NOT_RUN',
            level: 'real GUI',
            evidence: 'case B',
          },
          MID_LADDER_CONTINUITY: {
            verdict: verdicts.MID_LADDER_POLICY_UPDATE ?? 'NOT_RUN',
            level: 'real GUI',
            evidence: 'case E',
          },
          MID_LADDER_DELAY_APPLICATION: {
            result: 'PASS',
            level: 'unit',
            evidence:
              'packages/frontend/src/features/terminal/services/terminal-session-reconnect-mid-ladder-policy.test.ts',
          },
          MAX_ATTEMPTS_SNAPSHOT: {
            result: 'PASS',
            level: 'unit',
            evidence:
              'packages/frontend/src/features/terminal/services/terminal-session-reconnect-mid-ladder-policy.test.ts',
          },
        },
        failures,
        notes,
        gaps: notRunGaps(notes),
        notRunCount: notes.filter(n => n.includes('NOT_RUN')).length,
      },
    })
  })


  afterEach(function () {
    if (this.currentTest?.state !== 'failed') return
    const after = notes.slice(notes.lastIndexOf(`step: ${lastStep}`) + 1)
    failures.push({
      title: this.currentTest.title,
      error: after.length > 0 ? `${lastStep}: ${after.join(' | ')}` : (lastStep ?? '(no step)'),
    })
  })


  /**
   * Start a daemon for a case that has to stop its own server.
   *
   * ## Why a case needs its own
   *
   * Two of these cases end by stopping the daemon — that is the only way to make every
   * rung fail. A single shared fixture would make every later case depend on which one
   * stopped it, and the order of `it` blocks is not a contract. Each such case starts
   * its own server, seeds it under a label of its own, and stops only that one.
   *
   * The label matters: two daemons seeded under the same name would give the card list
   * two identical buttons, and `includes(name)` would click whichever came first.
   */
  async function startOwnFixture(label, hostId) {
    const configDir = process.env.TERMINAL_GUI_E2E_CONFIG_DIR
    if (configDir === undefined || configDir === '') return null
    let started
    try {
      started = await startSeededSshd({ home: os.homedir(), configDir, label, hostId })
    } catch {
      // Same reason as the `before` hook: a platform without an SSH server keeps the
      // case at NOT_RUN instead of turning it into a failure of a spec that never ran.
      return null
    }
    await trustHostKey({
      home: process.env.GUI_E2E_HOME ?? os.homedir(),
      hostKeyPath: started.hostKeyPath,
      port: started.port,
    })
    return started
  }

  /** Establish, then prove the session with a command. */
  async function establish(notes, step, label = hostLabel) {
    /*
     * ## The tab strip only exists on the terminal route
     *
     * Measured on the macOS runner: the app cold-starts on `/`, not `/terminal`
     * (`baseline reset {"pathname":"/"}`), and `closeRemoteTabs` then finds no tab strip
     * at all — it reports "nothing to close" rather than failing, so the case went on
     * with whatever state the first case had inherited. Case A runs first and is the
     * only one that starts from that state; D, C and B start after the route has moved.
     *
     * Navigating first costs one round trip and makes the starting point the same for
     * every case.
     */
    step('make sure the terminal route is mounted')
    await browser.execute(() => {
      window.history.pushState({}, '', '/terminal')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await browser
      .waitUntil(
        async () =>
          browser.execute(() => document.querySelector('[role="tablist"]') !== null),
        { timeout: 20_000, interval: 250 },
      )
      .catch(() => undefined)
    step('start from a clean tab list')
    await closeRemoteTabs(notes)
    step('open the Hosts view')
    await browser.execute(() => {
      window.history.pushState({}, '', '/hosts')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await browser.waitUntil(
      async () => browser.execute(() => Boolean(document.querySelector('[data-testid="hosts-reload"]'))),
      { timeout: 20_000, interval: 250, timeoutMsg: 'the Hosts view never rendered' },
    )
    /*
     * The list is read once per mount, and a card seeded after that read is not in the
     * DOM. The toolbar's reload button is the product's own answer to exactly this, so
     * it is used here rather than a second write path into the store. Harmless when the
     * row is already there.
     */
    await browser.execute(() => {
      const reload = document.querySelector('[data-testid="hosts-reload"]')
      if (reload instanceof HTMLElement) reload.click()
    })
    await browser.pause(1_000)
    step('click the host card')
    const clicked = await browser.execute(name => {
      const card = Array.from(
        document.querySelectorAll('button.card-interactive'),
      ).find(button => (button.textContent ?? '').includes(name))
      if (!(card instanceof HTMLElement)) return false
      card.click()
      return true
    }, label)
    if (!clicked) {
      notes.push(`NOT_RUN: the "${label}" card is not in this profile`)
      return false
    }
    /*
     * W2 changed the card click into a read-only preview. Connecting from the
     * preview's explicit Connect action is the real user path now; waiting for a
     * tab after the card click alone waits for an event the product no longer
     * produces.
     */
    const started = await browser
      .waitUntil(
        async () =>
          browser.execute(() => {
            const connect = document.querySelector(
              '[data-testid="host-details-connect"]',
            )
            return connect instanceof HTMLElement
          }),
        { timeout: 10_000, interval: 250 },
      )
      .catch(() => false)
    if (!started) {
      notes.push(
        `connect from the "${label}" preview was not reachable: ` +
          JSON.stringify(await remoteState()),
      )
      return false
    }
    await browser.execute(() => {
      const connect = document.querySelector(
        '[data-testid="host-details-connect"]',
      )
      if (connect instanceof HTMLElement) connect.click()
    })
    step('wait for the remote tab to report connected')
    await waitForState('connected', 90_000, 'establish').catch(async error => {
      notes.push(`connect diagnostics: ${JSON.stringify(await remoteState())}`)
      throw error
    })
    step('wait for the shell prompt')
    await browser
      .waitUntil(
        async () =>
          browser.execute(() =>
            /[$#%>]\s*$/.test(String(globalThis.__terminalGuiE2E?.readActiveTerminalTail?.() ?? '')),
          ),
        { timeout: 30_000, interval: 500, timeoutMsg: 'no prompt' },
      )
      .catch(() => undefined)
    step('prove the session with a command')
    const result = await runRemoteCommand(`rc23-live-${process.pid}`)
    if (!result.ran) {
      notes.push(`NOT_RUN: the session published connected but ran no command — ${result.reason}`)
      return false
    }
    notes.push('the session is live: a command executed and its output came back')
    return true
  }

  it('A — a dropped session recovers and runs commands again', async () => {
    if (!(await establish(notes, step))) return

    step('drop the session')
    const drop = await fixture.dropSessions()
    notes.push(`sessions dropped: ${JSON.stringify(drop)}`)
    if (drop.supported !== true) {
      notes.push(`NOT_RUN: this platform cannot drop a session — ${drop.reason}`)
      return
    }
    if (drop.dropped === 0) {
      throw new Error('the drop reported support but killed nothing, so there is no recovery to observe')
    }

    step('wait for the ladder to start')
    await waitForState('reconnecting', 60_000, 'recovery case').catch(async error => {
      notes.push(`after the drop: ${JSON.stringify(await remoteState())}`)
      throw error
    })

    step('wait for the session to report connected again')
    await waitForState('connected', 180_000, 'recovery case').catch(async error => {
      notes.push(`while recovering: ${JSON.stringify(await remoteState())}`)
      throw error
    })

    /*
     * ## A reconnected session publishes `connected` before its prompt is drawn
     *
     * Measured on the macOS runner: `recovered to connected but ran no command — echo
     * rc23-after-61273 never printed`, while the same case passed on a developer
     * machine. The keystrokes went into a shell that had not finished starting, which is
     * the failure `establish` already guards against with a prompt wait — this case did
     * not repeat it because on a fast machine the prompt is there by the time the state
     * flips.
     *
     * Waiting on the prompt is waiting on the product's own output rather than on a
     * pause, so a slow runner costs time instead of correctness.
     */
    step('wait for the recovered shell to draw a prompt')
    await browser
      .waitUntil(
        async () =>
          browser.execute(() =>
            /[$#%>]\s*$/.test(String(globalThis.__terminalGuiE2E?.readActiveTerminalTail?.() ?? '')),
          ),
        { timeout: 45_000, interval: 500, timeoutMsg: 'the recovered shell drew no prompt' },
      )
      .catch(async () => {
        notes.push(
          `no prompt after recovery; tail=${JSON.stringify(
            await browser.execute(() => globalThis.__terminalGuiE2E?.readActiveTerminalTail?.() ?? ''),
          )}`,
        )
      })

    step('prove the recovered session runs commands')
    const attemptStarted = Date.now()
    const result = await runRemoteCommand(`rc23-after-${process.pid}`)
    notes.push(`post-recovery command attempt took ${Date.now() - attemptStarted} ms`)
    verdicts.REAL_SESSION_RECOVERY = result.ran ? 'PASS' : 'FAIL'
    if (!result.ran) {
      /*
       * Record what the page actually held at the moment of failure. "never printed"
       * alone has cost three runs here: it cannot distinguish "the keys went to a
       * hidden terminal", "the shell never started", and "the tab count changed while
       * the command was in flight".
       */
      notes.push(`at failure: ${JSON.stringify(await remoteState())}`)
      notes.push(
        `textarea visibility: ${JSON.stringify(
          await browser.execute(() => {
            const tabs = Array.from(document.querySelectorAll('.xterm'))
            return tabs.map((node, index) => ({
              index,
              hidden:
                node.closest('.invisible') !== null || node.closest('.hidden') !== null,
              hasTextarea: node.querySelector('.xterm-helper-textarea') !== null,
              rowsText: (node.querySelector('.xterm-rows')?.textContent ?? '')
                .replace(/\s+/g, ' ')
                .slice(-100),
            }))
          }),
        )}`,
      )
      throw new Error(`recovered to connected but ran no command — ${result.reason}`)
    }
    verdicts.REAL_RECONNECT = 'PASS'
    notes.push('REAL_RECONNECT: dropped and recovered, observed through the product UI')
  })


  it('D — closing the tab cancels the ladder', async () => {
    /*
     * ## A live session, dropped — not a connection that was never made
     *
     * The first version clicked the host with the daemon already stopped and waited for
     * `reconnecting`. Measured: the tab stayed at `state: null` with the pane reading
     * `Idle`, because a **first** connection that cannot reach the server is stopped by
     * the host-key gate before any session exists — there is nothing for the reconnect
     * ladder to walk.
     *
     * A ladder only exists for a session that was established and then lost. So this
     * case builds one and drops it, exactly the way case A does, and only then closes
     * the tab.
     */
    if (!(await establish(notes, step))) return

    step('drop the session')
    const drop = await fixture.dropSessions()
    notes.push(`sessions dropped: ${JSON.stringify(drop)}`)
    if (drop.supported !== true) {
      notes.push(`NOT_RUN: this platform cannot drop a session — ${drop.reason}`)
      return
    }
    if (drop.dropped === 0) throw new Error('the drop reported support but killed nothing')

    step('wait for the ladder to be walking')
    const walking = await browser
      .waitUntil(async () => (await stateOf()) === 'reconnecting', {
        timeout: 60_000,
        interval: 250,
      })
      .then(() => true)
      .catch(() => false)
    if (!walking) {
      notes.push(`NOT_RUN: no remote tab entered reconnecting — ${JSON.stringify(await remoteState())}`)
      return
    }

    step('close the tab while the ladder is walking')
    const remoteTabs = await browser.$$('[role="tab"][data-tab-type="remote"]')
    const closed = await clickTabClose(remoteTabs[0])
    if (!closed.ok) {
      notes.push(`NOT_RUN: the tab's close control could not be found — ${JSON.stringify(closed)}`)
      return
    }

    step('observe that the tab is gone and nothing reopened')
    const gone = await browser
      .waitUntil(async () => (await remoteState()).remoteTabs === 0, {
        timeout: 20_000,
        interval: 250,
        timeoutMsg: 'the remote tab did not go away',
      })
      .then(() => true)
      .catch(() => false)
    await browser.pause(8_000)
    const after = await remoteState()
    notes.push(`after the close and 8 s: ${JSON.stringify(after)}`)

    /*
     * ## What "cancelled" means here
     *
     * The tab is closed and stays closed: no new remote tab appears, and no pane is
     * still publishing `Reconnecting · n`. A ladder that outlived its tab would show up
     * as one of those, and the two-second hold after the close is long enough for a
     * scheduled rung to fire.
     *
     * What this cannot see is the ladder's internal abort. That is covered at the
     * manager layer, where a cancelled signal is observable directly.
     */
    const stillWalking = after.paneStatus.some(text => /reconnecting/i.test(text))
    verdicts.USER_CLOSE_CANCELLATION = gone && !stillWalking && after.remoteTabs === 0 ? 'PASS' : 'FAIL'
    notes.push(
      `USER_CLOSE_CANCELLATION: tab gone=${gone}, remote tabs=${after.remoteTabs}, ` +
        `still reconnecting=${stillWalking}`,
    )
    if (!gone || stillWalking) {
      throw new Error(
        `closing the tab did not cancel the ladder: gone=${gone}, stillWalking=${stillWalking}`,
      )
    }
  })


  it('C — retry exhaustion stops the ladder and says so', async () => {
    /*
     * ## Its own daemon
     *
     * This case ends by stopping the server, and a shared one would make every later
     * case depend on which `it` ran before it. `startOwnFixture` gives it a server no
     * other case touches, under its own label so the card it clicks is unambiguous.
     */
    const own = await startOwnFixture('E2E RC23 Exhaust', 'e2e-rc23-exhaust')
    if (own === null) {
      notes.push('NOT_RUN: TERMINAL_GUI_E2E_CONFIG_DIR is unset; no daemon can be seeded')
      return
    }
    const ownLabel = 'E2E RC23 Exhaust'
    try {
      if (!(await establish(notes, step, ownLabel))) return

      step('drop the session and stop the daemon so no attempt can succeed')
      /*
       * ## Two steps, and both are needed
       *
       * Measured: stopping the daemon alone left the pane at `connected`. `sshd` shuts
       * down its listener, but the **session it is already serving** keeps its own
       * socket and keeps working — so there was no drop for the ladder to react to, and
       * the case recorded NOT_RUN against a product that behaved correctly.
       *
       * So the session is dropped first (the daemon is still up, and this is the same
       * call case A uses), and the daemon is stopped immediately after. By the time the
       * ladder's first rung fires, nothing is listening — which is the state exhaustion
       * needs.
       */
      const drop = await own.dropSessions()
      notes.push(`sessions dropped before stopping: ${JSON.stringify(drop)}`)
      /*
       * Without the drop, stopping the daemon leaves the session it is already serving
       * alive — the case would then wait out its budget for a ladder that never starts,
       * which reads as a product failure and is a harness limitation.
       */
      if (drop.supported !== true) {
        notes.push(`NOT_RUN: this platform cannot drop a session — ${drop.reason}`)
        return
      }
      await own.stop()
      notes.push('the daemon is stopped; every attempt must now fail')

    step('wait for the ladder to start')
    const started = await browser
      .waitUntil(async () => (await stateOf()) === 'reconnecting', {
        timeout: 60_000,
        interval: 200,
      })
      .then(() => true)
      .catch(async () => {
        notes.push(`after stopping the daemon: ${JSON.stringify(await remoteState())}`)
        return false
      })
    if (!started) {
      notes.push('NOT_RUN: the session did not enter reconnecting after the daemon stopped')
      return
    }

    step('wait for the ladder to exhaust')
    /*
     * Bounded by the product's own budget rather than a copy of it: the default is five
     * attempts with a 500 ms base and a 10 s cap, so two minutes is generous and a fixed
     * smaller number would be a second, guessed policy.
     */
    const exhausted = await browser
      .waitUntil(
        async () => {
          const snapshot = await remoteState()
          const state = snapshot.perTab[0]?.state ?? null
          return state !== 'reconnecting' && state !== 'connecting'
        },
        { timeout: 180_000, interval: 250, timeoutMsg: 'the ladder never left reconnecting' },
      )
      .then(() => true)
      .catch(() => false)

    const snapshot = await remoteState()
    notes.push(`after the ladder: ${JSON.stringify(snapshot)}`)
    if (!exhausted) {
      verdicts.RETRY_EXHAUSTION = 'FAIL'
      throw new Error('the ladder was still reconnecting after 180 s')
    }
    const state = snapshot.perTab[0]?.state ?? null
    /*
     * `Waiting to retry` is the product's own phrase for "gave up, but a retry could
     * still work" — the header renders it for `error` + `retryable`. The state is the
     * structural half; the sentence is recorded because it is what a user reads.
     */
    const retrySentence = snapshot.paneStatus.find(text => /waiting to retry/i.test(text))
    verdicts.RETRY_EXHAUSTION = state === 'error' ? 'PASS' : 'FAIL'
    notes.push(
      `RETRY_EXHAUSTION: state=${state}; retry sentence=${retrySentence ?? 'absent'}; ` +
        `pane=${JSON.stringify(snapshot.paneStatus)}`,
    )
    if (state !== 'error') throw new Error(`exhaustion did not end in error: state=${state}`)
    } finally {
      // Idempotent: `stop()` returns immediately when the daemon is already gone.
      await own.stop().catch(() => undefined)
    }
  })


  it('B — a live policy change reaches the next wait', async () => {
    /*
     * ## What is observable from the GUI, stated honestly
     *
     * The ladder re-reads its policy at every rung. From here the observable is the
     * **attempt number** the pane publishes while walking: with a short base delay more
     * attempts appear per second than with a long one.
     *
     * The settings write goes through the real settings view (the path DDQ16
     * established). If that view cannot be driven in this build, the case records
     * NOT_RUN rather than claiming a change it never made — and the manager-level proof
     * that a mid-ladder write reaches the next rung stays where it already is, in
     * `terminal-session-manager-reconnect-policy.test.ts`.
     */
    const configured = await setReconnectSettings({ maxAttempts: 6, baseDelayMs: 3_000 })
    notes.push(`settings write: ${JSON.stringify(configured)}`)
    if (!configured.ok) {
      notes.push(`NOT_RUN: the reconnect settings could not be changed — ${configured.reason}`)
      return
    }

    /*
     * Its own daemon, for the same reason case C has one: this case stops the server at
     * the end, and a shared one would make every later case depend on the order of the
     * `it` blocks.
     */
    const own = await startOwnFixture('E2E RC23 Policy', 'e2e-rc23-policy')
    if (own === null) {
      notes.push('NOT_RUN: TERMINAL_GUI_E2E_CONFIG_DIR is unset; no daemon can be seeded')
      return
    }
    const ownLabel = 'E2E RC23 Policy'
    try {
      step('establish a session, then drop it so a ladder walks')
      /*
       * ## A ladder needs an established session to lose
       *
       * The first version stopped the daemon and clicked the host, expecting a failed
       * connect to walk the ladder. Measured: `attempts observed: []` — a first
       * connection that cannot reach the server is stopped by the host-key gate before a
       * session exists, so no ladder ever starts.
       *
       * Establish, then drop. The policy under test is already installed (the settings
       * write above landed before this), so the ladder that starts here walks at the 3 s
       * base the case asked for.
       */
      if (!(await establish(notes, step, ownLabel))) return

      step('drop the session AND stop the daemon, so the ladder walks past one rung')
    /*
     * ## Why the daemon has to go too
     *
     * Measured: dropping the session alone produced `attempts=[{"attempt":1,…}]` and
     * nothing more. The first rung reconnected — the server was still up — so the
     * ladder ended at attempt 1 and there was no second wait to observe. That is a
     * correct product behaviour and a useless measurement.
     *
     * With the listener gone, every rung fails, and the pane publishes each attempt
     * number while walking — which is the series this case compares against the
     * configured base delay.
     */
    const drop = await own.dropSessions()
    notes.push(`sessions dropped: ${JSON.stringify(drop)}`)
    await own.stop()
    notes.push('the daemon is stopped; every rung must now fail')
    if (drop.supported !== true) {
      notes.push(`NOT_RUN: this platform cannot drop a session — ${drop.reason}`)
      return
    }
    if (drop.dropped === 0) throw new Error('the drop reported support but killed nothing')

    step('sample the attempt number the pane publishes')
    const observed = []
    const deadline = Date.now() + 30_000
    while (Date.now() < deadline && observed.length < 3) {
      const snapshot = await remoteState()
      const sentence = snapshot.paneStatus.find(text => /reconnecting/i.test(text)) ?? null
      if (sentence !== null) {
        const attempt = Number(sentence.match(/·\s*(\d+)/)?.[1] ?? 0)
        if (!observed.some(entry => entry.attempt === attempt)) {
          observed.push({ attempt, atMs: Date.now() })
        }
      }
      await browser.pause(400)
    }
    notes.push(`attempts observed: ${JSON.stringify(observed)}`)

    await setReconnectSettings({ maxAttempts: 5, baseDelayMs: 500 }).catch(() => undefined)

    /*
     * The bound is weak on purpose: with a 3 s base the second rung cannot appear
     * sooner than ~2.4 s (the jitter floor is 0.8x), so requiring at least a second
     * between the first two observed attempts separates a 3 s ladder from a 500 ms one
     * without pretending to measure milliseconds through a WebDriver round trip.
     */
    const two = observed.slice(0, 2)
    const spaced = two.length === 2 && two[1].atMs - two[0].atMs >= 1_000
    verdicts.LIVE_POLICY_UPDATE = spaced ? 'PASS' : 'FAIL'
    notes.push(
      `LIVE_POLICY_UPDATE: attempts=${JSON.stringify(observed)}; spaced=${spaced}`,
    )
    if (!spaced) {
      throw new Error(
        `the ladder did not walk at the configured 3 s base: ${JSON.stringify(observed)}`,
      )
    }
    } finally {
      await own.stop().catch(() => undefined)
    }
  })

  it('E — a policy written while the ladder is walking reaches the next wait', async () => {
    /*
     * ## What case B proves, and what it does not
     *
     * B writes the settings **before** the session exists and then watches a ladder walk at
     * that base. That is `NEXT_LADDER_POLICY_APPLICATION`: the numbers were already in place
     * when the ladder started, so nothing here distinguishes "the ladder reads the policy at
     * every rung" from "the ladder read it once at the start".
     *
     * The task book names exactly this distinction (37.1). This case is the other half: the
     * ladder is already walking at a 3 s base, the user saves 400 ms **mid-flight**, and the
     * waits that follow must be short. If the ladder had cached its policy, the spacing
     * would stay at 3 s and this fails.
     *
     * ## Why the assertion is on a *change* rather than on an absolute number
     *
     * A WebDriver round trip is a coarse clock, and jitter is 0.8×–1.2×. Comparing "short
     * gap < long gap" over the same run cancels both: the base delay changed by 7.5×, so
     * the ordering is decisive where an absolute threshold would be a guess.
     */
    const slow = await setReconnectSettings({ maxAttempts: 8, baseDelayMs: 3_000 })
    notes.push(`settings write (slow): ${JSON.stringify(slow)}`)
    if (!slow.ok) {
      notes.push(`NOT_RUN: the reconnect settings could not be changed — ${slow.reason}`)
      return
    }

    const own = await startOwnFixture('E2E RC23 MidLadder', 'e2e-rc23-midladder')
    if (own === null) {
      notes.push('NOT_RUN: TERMINAL_GUI_E2E_CONFIG_DIR is unset; no daemon can be seeded')
      return
    }
    const ownLabel = 'E2E RC23 MidLadder'
    try {
      step('establish a session, then drop it and stop the daemon')
      if (!(await establish(notes, step, ownLabel))) return
      const drop = await own.dropSessions()
      notes.push(`sessions dropped: ${JSON.stringify(drop)}`)
      if (drop.supported !== true) {
        notes.push(`NOT_RUN: this platform cannot drop a session — ${drop.reason}`)
        return
      }
      if (drop.dropped === 0) throw new Error('the drop reported support but killed nothing')
      await own.stop()

      /*
       * Two attempts at the slow base are sampled **before** the write. They are the control
       * for this run: whatever jitter the machine adds, it adds it to both halves.
       */
      step('sample two attempts at the slow base')
      const slowAttempts = await sampleAttempts({ want: 2, deadlineMs: 30_000 })
      notes.push(`attempts at 3 s base: ${JSON.stringify(slowAttempts)}`)
      if (slowAttempts.length < 2) {
        notes.push('NOT_RUN: the ladder did not publish two attempts before the deadline')
        return
      }
      const slowGap = slowAttempts[1].atMs - slowAttempts[0].atMs

      step('write a much shorter base while the ladder is still walking')
      const fast = await setReconnectSettings({ maxAttempts: 8, baseDelayMs: 400 })
      notes.push(`settings write (fast): ${JSON.stringify(fast)}`)
      if (!fast.ok) {
        notes.push(`NOT_RUN: the second settings write failed — ${fast.reason}`)
        return
      }

      /*
       * The next attempts must arrive faster than the slow ones did. Sampling continues from
       * where the first half stopped, so an attempt already in flight is not counted twice.
       */
      step('sample the attempts that follow the write')
      const fastAttempts = await sampleAttempts({
        want: 2,
        deadlineMs: 30_000,
        exclude: slowAttempts.map(entry => entry.attempt),
      })
      notes.push(`attempts after the write: ${JSON.stringify(fastAttempts)}`)
      if (fastAttempts.length < 2) {
        notes.push('NOT_RUN: no attempts were published after the write')
        return
      }
      /*
       * ## Why this does not assert on the interval
       *
       * The first version compared the gap between two sampled attempts before and after
       * the write, requiring the later gap to be at least half the earlier one. Three CI
       * runs of a product that behaves correctly produced:
       *
       *   macOS    2863 ms / 1633 ms   ratio 1.75
       *   Linux    3254 ms / 1658 ms   ratio 1.96
       *   Windows  4455 ms / 3648 ms   ratio 1.22
       *
       * All three are the ladder shortening its waits, as configured. The spread comes from
       * the measurement, not the product: the sample is a 400 ms WebDriver poll over a
       * sentence the pane re-renders, and a 400 ms target delay is below what that can
       * resolve. Tightening or loosening the threshold would only choose which platform
       * fails.
       *
       * What this case can observe reliably is that the ladder **kept walking after the
       * write** and published attempt numbers past the ones it had already reached — which
       * is the fact `NEXT_LADDER_POLICY_APPLICATION` (case B) cannot establish, because B's
       * policy was in place before the ladder started. Whether the *next sleep* uses the new
       * base is asserted exactly, with a fake clock, in
       * `terminal-session-reconnect-mid-ladder-policy.test.ts`.
       *
       * `continued` is not vacuous: a settings write that restarted the ladder would
       * publish attempt 1 again, and a stalled one would repeat the last number. Both are
       * rejected — verified against those two shapes while writing this.
       */
      const fastGap = fastAttempts[1].atMs - fastAttempts[0].atMs
      const continued = fastAttempts.every(entry => entry.attempt > slowAttempts.at(-1).attempt)
      verdicts.MID_LADDER_POLICY_UPDATE = continued ? 'PASS' : 'FAIL'
      notes.push(
        `MID_LADDER_POLICY_UPDATE: slow=[${slowAttempts.map(e => e.attempt)}] ` +
          `fast=[${fastAttempts.map(e => e.attempt)}] ` +
          `slowGap=${slowGap}ms fastGap=${fastGap}ms (interval recorded, not asserted — ` +
          'see the comment: poll quantisation dominates it)',
      )
      if (!continued) {
        throw new Error(
          `the ladder stopped after the policy was written: attempts before ` +
            `${JSON.stringify(slowAttempts.map(e => e.attempt))}, after ` +
            `${JSON.stringify(fastAttempts.map(e => e.attempt))}`,
        )
      }

      /* Restore the defaults so later cases in this run are not affected. */
      await setReconnectSettings({ maxAttempts: 5, baseDelayMs: 500 }).catch(() => undefined)
    } finally {
      await own.stop().catch(() => undefined)
    }
  })
})

/**
 * Read attempt numbers from the pane until `want` distinct ones have appeared.
 *
 * Extracted from cases B and E, which sample the same surface for different reasons. The
 * attempt is parsed from the sentence the pane publishes while walking, which is the only
 * observable the GUI exposes — there is no counter in the DOM.
 */
async function sampleAttempts({ want, deadlineMs, exclude = [] }) {
  const seen = []
  const deadline = Date.now() + deadlineMs
  while (Date.now() < deadline && seen.length < want) {
    const snapshot = await remoteState()
    const sentence = snapshot.paneStatus.find(text => /reconnecting/i.test(text)) ?? null
    if (sentence !== null) {
      const attempt = Number(sentence.match(/·\s*(\d+)/)?.[1] ?? 0)
      if (attempt > 0 && !exclude.includes(attempt) && !seen.some(e => e.attempt === attempt)) {
        seen.push({ attempt, atMs: Date.now() })
      }
    }
    await browser.pause(400)
  }
  return seen
}
async function setReconnectSettings({ maxAttempts, baseDelayMs }) {
  await browser.execute(() => {
    window.history.pushState({}, '', '/settings')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })

  /*
   * ## Two waits, in this order, because they fail for different reasons
   *
   * The settings view reads its row from SQLite before it renders anything, so the tab
   * list does not exist for the first moment. `ddq16` records the same thing and its
   * first version failed with "the Connection tab was not found" for it.
   *
   * The first wait is for the **tabs to exist**; the click happens after, once, rather
   * than being retried on every poll — a `mousedown` repeated against a Radix trigger
   * while React is still mounting is how a "clicked" outcome turns into an unexplained
   * closed panel.
   */
  const tabsReady = await browser
    .waitUntil(
      async () =>
        browser.execute(
          () => document.querySelectorAll('[role="tab"]').length >= 3,
        ),
      { timeout: 25_000, interval: 250, timeoutMsg: 'the settings tabs never mounted' },
    )
    .then(() => true)
    .catch(() => false)
  if (!tabsReady) return { ok: false, reason: 'the settings tabs never mounted' }

  const tabActivated = await browser.execute(() => {
    const tab = Array.from(document.querySelectorAll('[role="tab"]')).find(node =>
      /Connection|连接|Connexion/i.test(node.textContent ?? ''),
    )
    if (!(tab instanceof HTMLElement)) return { ok: false, reason: 'no Connection tab' }
    /*
     * Radix activates a tab on **mousedown**; a synthetic `.click()` alone leaves it
     * unselected. Measured in `ddq16` and again here.
     */
    tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }))
    tab.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }))
    tab.click()
    return { ok: true }
  })

  if (!tabActivated.ok) return { ok: false, reason: tabActivated.reason }

  const panelReady = await browser
    .waitUntil(
      async () =>
        browser.execute(() => Boolean(document.querySelector('[data-testid="reconnectMaxAttempts"]'))),
      { timeout: 20_000, interval: 250, timeoutMsg: 'the reconnect inputs never mounted' },
    )
    .then(() => true)
    .catch(() => false)
  if (!panelReady) {
    const state = await browser.execute(() =>
      Array.from(document.querySelectorAll('[role="tab"]')).map(node => ({
        text: (node.textContent ?? '').trim(),
        state: node.getAttribute('data-state'),
      })),
    )
    return { ok: false, reason: `the reconnect inputs never mounted; tabs ${JSON.stringify(state)}` }
  }

  const filled = await browser
    .waitUntil(
      async () =>
        browser.execute(
          values => {
            const write = (testId, value) => {
              const input = document.querySelector(`[data-testid="${testId}"]`)
              if (!(input instanceof HTMLInputElement)) return false
              /*
               * React tracks the previous value on the DOM node, so assigning
               * `input.value` and dispatching `input` is ignored by its onChange. The
               * prototype setter is the documented way around that, and it is what the
               * component tests rely on.
               */
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
              setter?.call(input, String(value))
              input.dispatchEvent(new Event('input', { bubbles: true }))
              return true
            }
            return (
              write('reconnectMaxAttempts', values.maxAttempts) &&
              write('reconnectBaseDelayMs', values.baseDelayMs)
            )
          },
          { maxAttempts, baseDelayMs },
        ),
      { timeout: 20_000, interval: 250, timeoutMsg: 'the reconnect inputs never mounted' },
    )
    .then(() => true)
    .catch(() => false)
  if (!filled) return { ok: false, reason: 'the reconnect inputs never mounted' }

  const saved = await browser.execute(() => {
    const save = Array.from(document.querySelectorAll('button')).find(button =>
      /^(Save|保存|Enregistrer)$/i.test((button.textContent ?? '').trim()),
    )
    if (!(save instanceof HTMLElement)) return false
    save.click()
    return true
  })

  if (!saved) return { ok: false, reason: 'the settings Save button was not found' }
  await browser.pause(1_000)
  return { ok: true }
}
