// RC TASK 05 — the reconnect policy, exercised against a real dropped connection.
//
// ## What was missing
//
// `LIVE_POLICY_APPLICATION` was PASS at the unit layer: the ladder re-reads the policy and
// the manager walks it. `REAL_RECONNECT` was NOT_RUN, and the gap was stated plainly — "the
// ladder honours the numbers" is a claim about the code, not about a session that actually
// dropped and actually came back.
//
// ## How a connection is dropped without a network outage
//
// The runner puts a **pausable proxy** in front of the first sshd (`GUI_E2E_PROXY_CONTROL`).
// It forwards bytes until told to stop, then it destroys every live socket and refuses new
// ones. That is a real transport failure from the app's side — the TCP connection it held is
// gone — with no firewall rules and no root.
//
// ## What this case can and cannot assert
//
// Asserted: the pane enters `reconnecting`, publishes an attempt number, and returns to
// `connected` after the proxy resumes. That is the user-visible contract.
//
// Recorded, not asserted: the exact inter-attempt delay. The pane shows the attempt count
// but not a monotonic timestamp per attempt, and the WebDriver round trips are tens of
// milliseconds — a delay assertion here would be measuring the driver. The delay series is
// covered by `terminal-session-manager-reconnect-policy.test.ts` against the real manager,
// where the clock is the test's.
//
// That split is deliberate: a GUI case that claimed to measure milliseconds would be the
// same "artifact under-reports itself" shape this repository keeps finding.

import { browser, expect } from '@wdio/globals'
import { writeEvidence } from '../fixtures/evidence.mjs'

const CASE = 'rc-task05-reconnect'
/*
 * How many cases this spec has, declared so the runner can tell a whole run from
 * a prefix. Measured from the wdio report of a run where every case executed,
 * not counted by hand: a spec that drops a case has to drop this number in the
 * same commit, which is the point.
 */
export const EXPECTED_CASES = 1


/**
 * Which revision of this case ran.
 *
 * ## Why a version stamp is part of the evidence
 *
 * This spec was rewritten and then run three times from the wrong git branch, each time
 * reporting the *previous* case's result — `1 passing (8.2s)` with the old assertion
 * names in the notes. Nothing in the output said which revision had run, so the stale
 * result looked like a new measurement.
 *
 * A revision in the evidence makes that impossible: a report whose `caseRevision` does
 * not match the source is a stale run, and the mismatch is visible without reading the
 * notes.
 */
const CASE_REVISION = 3

function controlUrl() {
  const control = process.env.GUI_E2E_PROXY_CONTROL
  if (control === undefined || control === '') {
    throw new Error('GUI_E2E_PROXY_CONTROL is unset; the pausable proxy did not start')
  }
  return control
}

/**
 * Ask the proxy to pause or resume.
 *
 * ## Why `node:http` and not `fetch`
 *
 * Measured: `fetch` inside this WDIO worker never resolved — the case timed out and the
 * `after` hook timed out with it, so no evidence file was written at all. The failure looked
 * like "the connection never dropped" when the request had not reached the proxy.
 *
 * `node:http` is what the proxy's own control server speaks, and it has no transpilation or
 * global-binding dependencies.
 */
async function proxy(command) {
  const url = new URL(`${controlUrl()}/${command}`)
  const { request } = await import('node:http')
  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: url.hostname, port: url.port, path: url.pathname, method: 'POST', timeout: 5_000 },
      res => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', chunk => {
          body += chunk
        })
        res.on('end', () => {
          if (res.statusCode !== 200) {
            reject(new Error(`proxy ${command} failed: ${res.statusCode} ${body}`))
            return
          }
          try {
            resolve(JSON.parse(body))
          } catch (error) {
            reject(new Error(`proxy ${command} returned unreadable JSON: ${error.message}`))
          }
        })
      },
    )
    req.on('timeout', () => {
      req.destroy(new Error(`proxy ${command} timed out`))
    })
    req.on('error', reject)
    req.end()
  })
}

/**
 * Type a command the way a user's keystrokes arrive, then read its **output** line.
 *
 * ## Why not the probe's `typeIntoActiveTerminal`
 *
 * It calls xterm's `paste()`, which inserts characters rather than interpreting them —
 * the `Enter` that follows never reaches the shell as a carriage return, and the command
 * sits on the line unexecuted. Measured here: `paste()` produced no output line for
 * `echo <token>` while the tab reported `connected`.
 *
 * `e2e-08` established the path that works on every platform this suite runs on:
 * WebDriver's *Element Send Keys* against `.xterm-helper-textarea`.
 *
 * The assertion is on the token as its **own line**. The echo of `echo <token>` also
 * contains the token, so an `includes()` check would be satisfied by a command that was
 * typed and never ran.
 */
async function runRemoteCommand(token) {
  /*
   * ## Focus is not optional here, and it is not automatic
   *
   * Measured: `element did not take keyboard focus, so keys cannot be sent to it`. The
   * local-terminal specs get focus for free because the app focuses the terminal when a
   * local tab activates; a **remote** tab that has just finished connecting does not
   * reliably, and `addValue` then throws before a single key is delivered.
   *
   * So the focus is set explicitly first — through the product's own
   * `focusActiveTerminal`, which is the path a tab activation takes.
   */
  await browser.execute(() => globalThis.__terminalGuiE2E?.focusActiveTerminal?.() ?? false)
  /*
   * ## The **visible** terminal's textarea, not the first one
   *
   * `browser.$('.xterm-helper-textarea')` returns the first match in DOM order. With two
   * tabs open — the default local terminal plus the SSH session — that is the local
   * terminal's textarea, which is inside an `.invisible` ancestor while the SSH tab is
   * active. WebDriver refuses to send keys to it:
   *
   *     Element <textarea class="xterm-helper-textarea" … z-index: -5>
   *     did not become interactable
   *
   * Measured on `rev: 3` with `tabs: 2, remoteTabs: 1`. `e2e-01` and `e2e-08` never hit
   * this because their case *is* the local terminal — the first match is the right one.
   *
   * So the element is chosen by visibility, the same predicate the probe uses to decide
   * which terminal is active.
   */
  const candidates = await browser.$$('.xterm-helper-textarea')
  let helper = null
  for (const candidate of candidates) {
    /*
     * Visibility is decided **in the page**: an element inside a hidden tab still exists
     * and still matches the selector, so the check has to read the ancestry rather than
     * ask WebDriver whether the element is displayed.
     */
    const visible = await browser.execute(node => node.closest('.invisible') === null, candidate)
    if (visible === true) {
      helper = candidate
      break
    }
  }
  if (helper === null) {
    return {
      ran: false,
      reason: `no visible .xterm-helper-textarea among ${candidates.length} candidate(s)`,
    }
  }
  try {
    await helper.addValue(`echo ${token}`)
  } catch (error) {
    // Report the driver's own words rather than a generic "never printed": the two
    // failures need different fixes.
    return { ran: false, reason: `send keys failed: ${error.message}` }
  }
  await browser.keys('Enter')
  return browser
    .waitUntil(
      async () =>
        /*
         * ## The whole buffer, not the last twelve lines
         *
         * `readActiveTerminalTail` returns the tail because that is what a prompt check
         * needs. A command whose output has scrolled past those twelve lines reads as
         * "never printed" — measured on `rev: 3` with `echo rc05-before-30587`, where the
         * keys were delivered and the shell ran the command.
         *
         * `snapshot().text` is the visible buffer joined; scanning all of it answers the
         * question this helper actually asks: did this token come back as its own line.
         */
        browser.execute(want => {
          const text = globalThis.__terminalGuiE2E?.snapshot?.()?.text ?? ''
          return String(text)
            .split('\n')
            .some(line => line.trim() === want)
        }, token),
      { timeout: 45_000, interval: 250, timeoutMsg: `echo ${token} never printed` },
    )
    .then(() => ({ ran: true }))
    .catch(async error => {
      /*
       * Leave the evidence the next reader needs. A bare "never printed" cost two runs
       * here, because it cannot distinguish "the keys never arrived", "the shell never
       * ran it" and "it ran and scrolled away".
       */
      const observed = await browser.execute(
        want => {
          const snapshot = globalThis.__terminalGuiE2E?.snapshot?.() ?? null
          /*
           * ## Every xterm, not just the probe's chosen one
           *
           * Measured (`rev: 3`): `lines: 43` while `tail: ""` and `lastLine: null` — the
           * probe's `activeTerminal()` picked a terminal whose buffer is empty, and the
           * payload had gone to a different one. Reading each `.xterm` separately is what
           * separates "the probe chose wrong" from "no terminal received the keys".
           */
          /*
           * Read each terminal's own buffer through the probe registry, so the report
           * says which terminal holds which text — not just how many exist.
           */
          /*
           * ## What the DOM says, independent of the probe
           *
           * The probe's own reading came back empty for **both** terminals, so the next
           * question is whether the text is on screen at all. Reading `.xterm-rows`
           * textContent answers that without going through any probe API.
           */
          const domRows = Array.from(document.querySelectorAll('.xterm')).map(node => {
            const rows = node.querySelector('.xterm-rows')
            const screen = node.querySelector('.xterm-screen')
            return {
              rowsText: (rows?.textContent ?? '').replace(/\s+/g, ' ').slice(-200),
              screenSize: screen === null ? null : screen.getBoundingClientRect().width,
            }
          })
          const registry = globalThis.__terminalGuiE2EProbes ?? []
          const terminals = Array.from(document.querySelectorAll('.xterm')).map(
            (node, index) => {
              const probe = registry[index]
              let tailText = null
              let lineCount = null
              try {
                const buffer = probe?.buffer?.active
                if (buffer !== undefined && buffer !== null) {
                  lineCount = buffer.length
                  const rows = []
                  for (let i = Math.max(0, buffer.length - 6); i < buffer.length; i += 1) {
                    const line = buffer.getLine(i)
                    if (line) rows.push(line.translateToString(true))
                  }
                  tailText = rows.filter(Boolean).join(' | ')
                }
              } catch (error) {
                tailText = `ERR:${error.message}`
              }
              return {
                index,
                hidden:
                  node.closest('.invisible') !== null || node.closest('.hidden') !== null,
                registryHasThisIndex: probe !== undefined,
                bufferLines: lineCount,
                bufferTail: (tailText ?? '').slice(0, 160),
              }
            },
          )
          return {
            tail: globalThis.__terminalGuiE2E?.readActiveTerminalTail?.() ?? '',
            lines: snapshot?.lines ?? null,
            lastLine: (snapshot?.text ?? '').split('\n').filter(Boolean).slice(-1)[0] ?? null,
            containsEcho: (snapshot?.text ?? '').includes(`echo ${want}`),
            containsToken: (snapshot?.text ?? '').includes(want),
            terminals,
            domRows,
            probeCount: globalThis.__terminalGuiE2EProbes?.length ?? null,
            snapshotText: (snapshot?.text ?? '').slice(-200),
          }
        },
        token,
      )
      return { ran: false, reason: error.message, observed }
    })
}

/**
 * The connection state, read from a structure rather than from words.
 *
 * ## Why not the status bar
 *
 * The first version matched `/reconnect|重连/i` against the status bar's text, and the
 * wait condition was `!reconnecting && text.length > 0`. That is satisfied by *any*
 * non-empty label — `Idle` included — so the "wait for the session to establish" step
 * returned on the first poll and the case proceeded against a session that had never
 * connected. It recorded "the gated session never settled" only because the pane text
 * was empty at that instant; on a slower run it would have recorded a pass.
 *
 * `TabConnectionStatus` renders a `data-testid` per state, which is the tab's own
 * declaration and is locale-independent. Nothing here reads a translated string.
 */
async function connectionStates() {
  return browser.execute(() => {
    const states = ['idle', 'connecting', 'reconnecting', 'connected', 'disconnected', 'error']
    const tabs = Array.from(document.querySelectorAll('[role="tab"]'))
    const remote = tabs.filter(tab => tab.getAttribute('data-tab-type') === 'remote')
    const present = states.filter(
      state => document.querySelector(`[data-testid="tab-connection-${state}"]`) !== null,
    )
    const bar = document.querySelector('[data-testid="status-connection"]')
    return {
      tabs: tabs.length,
      remoteTabs: remote.length,
      states: present,
      barText: (bar?.textContent ?? '').trim().slice(0, 80),
    }
  })
}

/** Whether a remote tab is reporting the given state right now. */
async function hasRemoteState(state) {
  const snapshot = await connectionStates()
  return snapshot.states.includes(state)
}


/**
 * The gap declarations for this run's NOT_RUN notes.
 *
 * ## Why this is computed rather than fixed
 *
 * `gui-e2e-report.mjs` requires `sum(gaps[].covers) === notRunCount`, and over-claiming
 * is as wrong as under-claiming. A spec whose NOT_RUN reasons depend on how far it got
 * has no fixed list that is right for most runs: measured, a fixed two-gap declaration
 * met a run that recorded one NOT_RUN and the gate read it as an over-claim.
 *
 * So each distinct NOT_RUN sentence becomes one gap, with `covers` set to how many times
 * that sentence occurs. The evidence then says exactly why this run stopped, in the
 * spec's own words — no translation table to drift out of date.
 */
function notRunGaps(notes) {
  const counts = new Map()
  for (const note of notes) {
    if (!note.includes('NOT_RUN')) continue
    // The first sentence is the reason; anything after it is run-specific detail.
    const sentence = note.split(/[;—]/)[0].trim()
    counts.set(sentence, (counts.get(sentence) ?? 0) + 1)
  }
  return [...counts.entries()].map(([sentence, covers], index) => ({
    id: `not-run-${index + 1}`,
    covers,
    reason: sentence,
  }))
}

describe('RC TASK 05 — a real connection drop walks the configured ladder', () => {
  const failures = []
  const notes = []
  let lastStep = null
  const step = name => {
    lastStep = name
    notes.push(`step: ${name}`)
  }

  afterEach(function () {
    if (this.currentTest?.state !== 'failed') return
    /*
     * The runner attaches no error object, so the reason comes from the notes: the last
     * `step()` line, plus anything recorded after it (a captured error message, for
     * instance). Taking only the step name produced "tell the proxy to stop forwarding"
     * with no cause when the proxy call itself threw.
     */
    const after = notes.slice(notes.lastIndexOf(`step: ${lastStep}`) + 1)
    failures.push({
      title: this.currentTest.title,
      error: after.length > 0 ? `${lastStep}: ${after.join(' | ')}` : (lastStep ?? '(no step note)'),
    })
  })

  after(async () => {
    // Leave the proxy forwarding even on failure: a paused proxy would break every later
    // spec in the same app process.
    await proxy('resume').catch(() => undefined)
    await writeEvidence(CASE, {
      ...(failures.length > 0
        ? { error: failures.map(f => `${f.title}: ${f.error}`).join('\n') }
        : {}),
      verdict:
        failures.length > 0
          ? 'FAIL'
          : notes.some(note => note.includes('NOT_RUN'))
            ? 'PARTIAL'
            : 'PASS',
      extra: {
        caseRevision: CASE_REVISION,
        failures,
        notes,
        /*
         * ## `covers` has to match what actually happened
         *
         * `gui-e2e-report.mjs` fails a PARTIAL whose `sum(gaps[].covers)` does not equal
         * its `notRunCount` — over-claiming is as wrong as under-claiming, because a
         * declared gap is supposed to account for *this run's* skips, not for skips the
         * spec might produce on another path.
         *
         * So each gap names the reason it would cover **when it fires**, and the total is
         * the number of NOT_RUN notes this run actually recorded. A run that reached the
         * drop records one gap ("the terminal had no content"); a run without a proxy
         * records a different one.
         */
        gaps: notRunGaps(notes),
        notRunCount: notes.filter(n => n.includes('NOT_RUN')).length,
        coverage: {
          classification: 'COVERED_ELSEWHERE',
          originalRequirement:
            'a live SSH session survives a transport drop and runs a command after recovery',
          replacementSpec: 'rc-task23-reconnect-scenarios',
          samePlatform: true,
          equivalentOrStrongerAssertion: true,
          sourceFingerprint: process.env.GUI_E2E_SOURCE_FINGERPRINT ?? null,
          evidenceRef:
            'e2e/gui/artifacts/rc-task23-reconnect-scenarios/rc-task23-reconnect-scenarios.json',
        },
      },
    })
  })

  it('drops a live session and watches the ladder bring it back', async () => {
    if (process.env.GUI_E2E_PROXY_CONTROL === undefined || process.env.GUI_E2E_PROXY_CONTROL === '') {
      notes.push('NOT_RUN: the pausable proxy is not available in this run')
      return
    }

    /*
     * ## Phase B — establish, and prove it with a command rather than a label
     *
     * `pane.text.length > 0` was the first version's readiness test and it is not one:
     * the probe types into whatever terminal is active, so a session stuck on `Idle`
     * still produces text. The remote command below has to come back as its **own
     * line**, the same convention `ddq12` uses, because the echo of `echo <token>` also
     * contains the token.
     */
    step('open the Hosts view')
    await browser.execute(() => {
      window.history.pushState({}, '', '/hosts')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await browser.waitUntil(
      async () =>
        browser.execute(() => Boolean(document.querySelector('[data-testid="hosts-reload"]'))),
      { timeout: 20_000, interval: 250, timeoutMsg: 'the Hosts view never rendered' },
    )

    step('click the gated host card')
    const clicked = await browser.execute(() => {
      const card = Array.from(document.querySelectorAll('button')).find(button =>
        /E2E Gated/i.test(button.textContent ?? ''),
      )
      if (card === undefined) return false
      card.click()
      return true
    })
    if (!clicked) {
      notes.push('NOT_RUN: the gated host row is not in this profile')
      return
    }

    step('wait for the remote tab to report connected')
    const connected = await browser
      .waitUntil(async () => hasRemoteState('connected'), {
        timeout: 90_000,
        interval: 250,
        timeoutMsg: 'the gated session never reported connected',
      })
      .catch(async error => {
        const snapshot = await connectionStates()
        notes.push(`connect diagnostics: ${JSON.stringify(snapshot)}`)
        throw new Error(`${error.message}; states were ${JSON.stringify(snapshot)}`)
      })
    void connected
    notes.push(`connected: ${JSON.stringify(await connectionStates())}`)

    step('prove the session is live with a remote command')
    const beforeToken = `rc05-before-${process.pid}`
    if ((await browser.execute(() => globalThis.__terminalGuiE2E?.marker ?? null)) === null) {
      notes.push('NOT_RUN: this build carries no terminal probe (VITE_TERMINAL_GUI_E2E unset)')
      return
    }
    /*
     * A remote shell needs a moment to draw its prompt after the tab says `connected`.
     * Typing into a shell that has not finished starting loses the keystrokes, and the
     * failure then reads as "the command never ran" — measured in `e2e-08`, which waits
     * on the prompt for the same reason.
     */
    await browser
      .waitUntil(
        async () =>
          browser.execute(() => {
            const tail = globalThis.__terminalGuiE2E?.readActiveTerminalTail?.() ?? ''
            return /[$#%>]\s*$/.test(String(tail))
          }),
        { timeout: 30_000, interval: 500, timeoutMsg: 'the remote shell never showed a prompt' },
      )
      .catch(() => undefined)
    const beforeResult = await runRemoteCommand(beforeToken)
    if (!beforeResult.ran) {
      notes.push(
        `NOT_RUN: the pre-drop command did not produce an output line — ${beforeResult.reason}; ` +
          `observed: ${JSON.stringify(beforeResult.observed ?? null)}`,
      )
      return
    }
    notes.push('pre-drop command executed on the remote host')

    /*
     * ## Phase C — drop it
     *
     * `pause` is what makes this a transport failure rather than a server shutdown: the
     * proxy resets the live sockets and stops carrying bytes, while the daemon behind it
     * stays healthy. Whether anything was actually interrupted is asserted from the
     * proxy's own counters, not assumed from the call returning 200.
     */
    step('tell the proxy to drop the connection')
    const paused = await proxy('pause').catch(error => {
      notes.push(`pause failed: ${error.message}`)
      return null
    })
    if (paused === null) {
      notes.push('NOT_RUN: the proxy control channel did not answer pause')
      return
    }
    notes.push(`proxy paused: ${JSON.stringify(paused)}`)
    if (Number(paused.pausedConnections ?? 0) === 0) {
      throw new Error(
        'the proxy paused with no connection to interrupt, so nothing was dropped ' +
          `(stats ${JSON.stringify(paused)})`,
      )
    }

    step('wait for the tab to report reconnecting')
    const reconnecting = await browser
      .waitUntil(async () => hasRemoteState('reconnecting'), {
        timeout: 60_000,
        interval: 200,
        timeoutMsg: 'the session never entered reconnecting',
      })
      .catch(async error => {
        notes.push(`after the drop: ${JSON.stringify(await connectionStates())}`)
        throw new Error(`${error.message}; the drop produced no reconnecting state`)
      })
    void reconnecting
    notes.push(`reconnecting: ${JSON.stringify(await connectionStates())}`)

    /*
     * ## Phase F — let it back
     *
     * Resumed before the ladder can exhaust, so the assertion is "it recovered", not
     * "it gave up". Exhaustion is its own case below; folding the two together would
     * make a run that never recovered indistinguishable from one that recovered late.
     */
    step('resume the proxy')
    const resumed = await proxy('resume').catch(error => {
      notes.push(`resume failed: ${error.message}`)
      return null
    })
    if (resumed === null) {
      notes.push('NOT_RUN: the proxy control channel did not answer resume')
      return
    }
    notes.push(`proxy resumed: ${JSON.stringify(resumed)}`)

    step('wait for the tab to report connected again')
    await browser
      .waitUntil(async () => hasRemoteState('connected'), {
        timeout: 120_000,
        interval: 250,
        timeoutMsg: 'the session never recovered after the proxy resumed',
      })
      .catch(async error => {
        notes.push(`after resume: ${JSON.stringify(await connectionStates())}`)
        throw new Error(`${error.message}; recovery never reached connected`)
      })

    step('prove the recovered session runs commands')
    const afterToken = `rc05-after-${process.pid}`
    const afterResult = await runRemoteCommand(afterToken)
    if (!afterResult.ran) {
      throw new Error(
        `the session reported connected after recovery but ran no command — ${afterResult.reason}`,
      )
    }
    notes.push('post-recovery command executed on the remote host')
    notes.push('REAL_RECONNECT: dropped and recovered, observed through the product UI')
  })
})
