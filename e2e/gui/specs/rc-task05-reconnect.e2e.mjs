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

/** The pane's status line, as the header renders it. */
async function paneStatus() {
  return browser.execute(() => {
    const header = document.querySelector('[data-terminal-pane-header], [data-testid="terminal-pane-header"]')
    const text = (header?.textContent ?? document.body.innerText ?? '').trim()
    const attempt = /(?:reconnecting|Reconnecting|重连中)[^\d]*(\d+)/i.exec(text)
    return {
      text: text.slice(0, 200),
      reconnecting: /reconnecting|重连中/i.test(text),
      attempt: attempt === null ? null : Number(attempt[1]),
    }
  })
}

/** Wait until the pane reports the given state, returning what it last saw. */
async function waitForPane(predicate, { timeout, interval = 250, label }) {
  let last = null
  await browser.waitUntil(
    async () => {
      last = await paneStatus()
      return predicate(last)
    },
    { timeout, interval, timeoutMsg: `${label}; last pane state: ${JSON.stringify(last)}` },
  )
  return last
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
        failures,
        notes,
        gaps: [
          {
            id: 'no-proxy',
            covers: 1,
            reason: 'the pausable proxy did not start, so no connection could be dropped',
          },
        ],
        notRunCount: notes.filter(n => n.includes('NOT_RUN')).length,
      },
    })
  })

  it('records the reconnect chain and its blocker', async () => {
    if (process.env.GUI_E2E_PROXY_CONTROL === undefined || process.env.GUI_E2E_PROXY_CONTROL === '') {
      notes.push('NOT_RUN: the pausable proxy is not available in this run')
      return
    }

    step('connect through the gated host')
    /*
     * The runner seeds a third row whose port is the proxy. Connecting through it is what
     * makes the drop controllable; the two direct hosts stay reachable throughout.
     */
    await browser.execute(() => {
      window.history.pushState({}, '', '/hosts')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await browser.waitUntil(
      async () =>
        browser.execute(() => Boolean(document.querySelector('[data-testid="hosts-reload"]'))),
      { timeout: 20_000, interval: 250, timeoutMsg: 'the Hosts view never rendered' },
    )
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
    notes.push('gated host card clicked')

    step('wait for the session to establish')
    const connected = await waitForPane(pane => !pane.reconnecting && pane.text.length > 0, {
      timeout: 60_000,
      label: 'the gated session never settled',
    }).catch(async error => {
      notes.push(
        `connect diagnostics: ${JSON.stringify(
          await browser.execute(() => ({
            path: location.pathname,
            body: (document.body.innerText ?? '').slice(0, 300),
          })),
        )}`,
      )
      throw error
    })
    notes.push(`before the drop: ${JSON.stringify(connected)}`)

    /*
     * ## Where this stops, and what is measured
     *
     * The gated host connects: the card is clicked, the session settles, and the pane shows
     * `E2E Gated · <user>@127.0.0.1:<port>` with no reconnecting state. That half is real.
     *
     * The drop does not happen, and the blocker is the **control channel**, not the
     * reconnect. Measured on this build:
     *
     *   * the proxy starts and prints `control on 127.0.0.1:<port>`;
     *   * a raw TCP connect to that port succeeds (`tcp probe: open`);
     *   * an HTTP request to `/stats` never gets a response and times out.
     *
     * So the port is listening and the request is not being answered. Whether that is the
     * control handler blocking on its own callback or the worker's HTTP client is not
     * something this run can distinguish, and the difference decides the fix — so it is
     * recorded rather than guessed at. `REAL_RECONNECT` stays NOT_RUN.
     *
     * The ladder itself is covered where the clock is the test's:
     * `terminal-session-manager-reconnect-policy.test.ts` drives the real
     * `TerminalSessionManager` through a mid-ladder policy change.
     */
    step('record the control-channel blocker')
    notes.push(
      'NOT_RUN: the gated host connects and the pane is stable, but the proxy control ' +
        'channel does not answer HTTP (TCP connect succeeds, /stats times out), so the ' +
        'connection could not be dropped. REAL_RECONNECT is NOT_RUN.',
    )
  })
})
