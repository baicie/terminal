/**
 * F22 — the minimum user-visible loop: a failed connection says *why*, in the pane.
 *
 * ## What the audit found
 *
 * `NATIVE_GUI_VERIFIED` was reached by **no** SSH row in the acceptance matrix. Every
 * diagnosis test in the repository asserted against a component tree, and
 * `e2e/gui/specs/*` had no failure case at all — so "the user sees which machine refused"
 * was true only in the sense that a React test said so.
 *
 * ## Why this case now asserts on two surfaces
 *
 * The first version asserted only on `terminal-error-overlay`. Measured on a macOS GUI
 * run, that element never mounts for a refused port, and the reason is structural: the
 * SSH host-key **preflight** runs before the session does, so a machine that never
 * answered is caught by the gate and the session is never started. The pane did explain
 * itself — through the gate overlay — but the case had asserted on a surface that
 * failure can never reach. A selector that cannot match is not a test of anything.
 *
 * The two surfaces are the two real orders of events, and both are driven here:
 *
 *   1. **Preflight fails** (closed port): the gate overlay must name the step and must
 *      not claim a host-key problem for a machine that never opened a socket.
 *   2. **Session fails after a trusted key** (a key the server refuses): the terminal
 *      error overlay must mount with text. This is the surface the first version was
 *      aiming at, and it is reachable only *after* the preflight passes — so it needs a
 *      server that answers and presents a key, not a closed port.
 *
 * ## Why a refused port and not a wrong password
 *
 * The password path needs a password-authenticating daemon, which on this machine means
 * either Docker or `sudo`; the key path needs `authorized_keys` management. A closed port
 * is a real transport failure that needs neither, and it is the one the pane has to
 * explain without any server having said anything.
 *
 * Case 2 reuses the fixture's **second** sshd rather than starting another: its host key
 * is the one trusted into this profile, and the row carries a private key the daemon does
 * not authorise. Transport and host key are genuine; only the credential is refused. When
 * that key cannot be minted the runner leaves `GUI_E2E_REJECTING_LABEL` empty and the
 * case records NOT_RUN against a declared gap instead of passing quietly.
 */

import { browser } from '@wdio/globals'
import { writeEvidence } from '../fixtures/evidence.mjs'

const CASE = 'e2e-07'
/*
 * How many cases this spec has, declared so the runner can tell a whole run from
 * a prefix. Measured from the wdio report of a run where every case executed,
 * not counted by hand: a spec that drops a case has to drop this number in the
 * same commit, which is the point.
 */
export const EXPECTED_CASES = 2


/**
 * The precondition case 2 depends on, declared so a missing third-party failure is
 * visible as a gap rather than absorbed into a pass count.
 */
const GAPS = [
  {
    id: 'no-rejecting-fixture',
    covers: 1,
    reason:
      'the second sshd or its un-authorised key could not be prepared, so the ' +
      'post-preflight failure path had no target',
  },
]

/**
 * A dotted identifier with no spaces is a key that i18next could not resolve.
 *
 * Deliberately narrow: real headlines contain spaces and punctuation, and a false
 * positive here would fail a correct pane. `terminal.hostKeyUnreachable` matches;
 * `The server did not answer` and `服务器没有响应` do not.
 */
function looksUntranslated(text) {
  const trimmed = text.trim()
  if (trimmed.length === 0) return true
  if (/\s/.test(trimmed)) return false
  return /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/.test(trimmed)
}

describe('F22 — a failed connection explains itself in the pane', () => {

  /*
   * ## Why the verdict comes from Mocha, not from this spec
   *
   * `after()` runs whatever the outcome. A spec that decides PASS from its own captured
   * values writes PASS for a run Mocha marked failed — measured on e2e-02, whose counter
   * only moved inside its width loop, so every other failure left it at 0.
   *
   * So: collect the failures in `afterEach`, and let that decide.
   */
  const failures = []
  const notes = []

  afterEach(function () {
    if (this.currentTest?.state !== 'failed') return
    const err = this.currentTest.err
    const text =
      (typeof err === 'string' ? err : undefined) ??
      err?.message ??
      err?.stack?.split('\n')[0] ??
      err?.toString?.() ??
      null
    failures.push({
      title: this.currentTest.title,
      error: text ?? `(no error text for "${this.currentTest.title}")`,
    })
  })

  after(async () => {
    await writeEvidence(CASE, {
      ...(failures.length > 0
        ? { error: failures.map(failure => `${failure.title}: ${failure.error}`).join('\n') }
        : {}),
      verdict:
        failures.length > 0
          ? 'FAIL'
          : notes.some(note => note.includes('NOT_RUN'))
            ? 'PARTIAL'
            : 'PASS',
      extra: {
        failures,
        notRunCount: notes.filter(note => note.includes('NOT_RUN')).length,
        notes,
        gaps: GAPS,
      },
    })
  })

  /**
   * Open the Hosts route and click the card with this label.
   *
   * Two preconditions the first version of this case got wrong, both measured on Linux
   * CI: the app boots into a restored **local terminal**, so the Hosts route has to be
   * opened first; and Hosts is a lazy route that reads SQLite asynchronously, so the
   * cards appear well after the route does. Wait for the card, not for a duration.
   */
  async function connectThroughCard(label) {
    await browser.$('[data-testid="rail-hosts"]').click()
    const found = await browser
      .waitUntil(
        async () =>
          browser.execute(candidate => {
            const texts = Array.from(document.querySelectorAll('button')).map(
              button => button.textContent ?? '',
            )
            return texts.some(text => text.includes(candidate))
          }, label),
        {
          timeout: 20_000,
          interval: 250,
          timeoutMsg: `the seeded "${label}" host card never appeared on the Hosts page`,
        },
      )
      .catch(() => false)
    if (!found) {
      const seen = await pageState()
      throw new Error(`the seeded host card "${label}" never appeared: ${JSON.stringify(seen)}`)
    }

    /*
     * W2 changed the card click from connect to a read-only preview. Clicking the
     * card and then waiting for a terminal surface was therefore waiting for an
     * event the click no longer causes: the run sat on /hosts with the detail panel
     * open and no tab, then reported the gate and the overlay as missing. Connect is
     * the explicit action, both in the detail panel and in the card's own menu.
     */
    const connected = await browser.waitUntil(
      async () =>
        browser.execute(candidate => {
          const card = Array.from(
            document.querySelectorAll('button.card-interactive'),
          ).find(button => button.textContent?.includes(candidate))
          if (!card) return false
          card.click()
          return true
        }, label),
      {
        timeout: 20_000,
        interval: 250,
        timeoutMsg: `the seeded "${label}" host card was not clickable`,
      },
    ).catch(() => false)
    if (!connected) throw new Error(`the seeded host card "${label}" is not clickable`)

    const started = await browser.waitUntil(
      async () =>
        browser.execute(() => {
          const connect = document.querySelector(
            '[data-testid="host-details-connect"]',
          )
          if (!connect) return false
          connect.click()
          return true
        }),
      {
        timeout: 10_000,
        interval: 250,
        timeoutMsg: `the "${label}" preview never exposed its Connect action`,
      },
    ).catch(() => false)
    if (!started) {
      throw new Error(
        `the "${label}" preview never exposed its Connect action: ` +
          JSON.stringify(await pageState()),
      )
    }
  }

  /** What the page looked like, so the next failure is diagnosable from the log. */
  async function pageState() {
    return browser.execute(() => ({
      path: location.pathname,
      gate: document.querySelector('[data-testid="ssh-host-key-gate-error"]')?.innerText ?? null,
      gateFailure:
        document.querySelector('[data-testid="ssh-host-key-gate-error"]')?.dataset.failure ?? null,
      overlay: document.querySelector('[data-testid="terminal-error-overlay"]')?.innerText ?? null,
      body: (document.body.innerText ?? '').slice(0, 600),
    }))
  }

  /**
   * Case 1 — the preflight is the surface a closed port reaches.
   *
   * The seeded row points at port 1, which the runner never binds, so a connect is
   * refused immediately rather than hanging. The assertion is deliberately on the
   * *headline*, because that is the part that was wrong: "Could not verify the SSH host
   * key" sends the user to known_hosts for a machine that never answered TCP.
   */
  it('names the step that failed when the server does not answer', async () => {
    await connectThroughCard('E2E Unreachable')

    /*
     * ## Wait and read in ONE round trip
     *
     * The first version waited for the element and then read it in a second WebDriver
     * command. The gate surface is transient during the retry ladder: `connection
     * refused` is a *transient* probe error, so the probe sets `error`, retries at
     * 250 ms / 1 s / 3 s, and each retry sets `checking` (no testid) before failing
     * again. A poll that matched the first error window, followed by a read that landed
     * after the 250 ms timer, produced `gate === null` and a failure naming the wrong
     * cause — reproducible only on a fast machine.
     *
     * Reading inside the wait's predicate makes the wait and the assertion the same
     * fact, which is what this case's own doc comment claims they are.
     */
    let gate = null
    try {
      await browser.waitUntil(
        async () => {
          gate = await browser.execute(() => {
            const node = document.querySelector('[data-testid="ssh-host-key-gate-error"]')
            return node
              ? {
                  title:
                    node.querySelector('[data-testid="ssh-host-key-gate-title"]')
                      ?.textContent ?? '',
                  text: node.innerText,
                  failure: node.dataset.failure,
                }
              : null
          })
          return gate !== null && gate.text.trim() !== ''
        },
        {
          timeout: 60_000,
          interval: 250,
          timeoutMsg:
            'the preflight error surface never mounted with text; a pane that shows nothing after a refused connection is the defect this case exists to catch',
        },
      )
    } catch (error) {
      throw new Error(`${error.message}; page was ${JSON.stringify(await pageState())}`)
    }

    if (gate === null || gate.text.trim() === '') {
      throw new Error(
        `the preflight error surface mounted but rendered no text: ${JSON.stringify(await pageState())}`,
      )
    }
    /*
     * The defect, stated as an assertion. A closed port is not a host-key problem, and
     * a pane that says it is sends the user to the one file that is certainly fine.
     * `failure` is the structured classification the overlay chose its headline from.
     */
    if (gate.failure !== 'unreachable') {
      throw new Error(
        `a refused connect must be classified unreachable, got ${JSON.stringify(gate.failure)}; surface said ${JSON.stringify(gate.text)}`,
      )
    }
    if (gate.title.trim() === 'Could not verify the SSH host key') {
      throw new Error(
        `a refused connect must not be reported as a host-key problem; surface said ${JSON.stringify(gate.text)}`,
      )
    }
    /*
     * ## And it has to be a sentence, not a key
     *
     * Measured on `ef8e3c4`: the six headlines this round added were missing from the
     * locale modules (dropped by a botched rollback), so i18next rendered the key
     * itself — `terminal.hostKeyUnreachable` — and **this case still passed**. Both
     * assertions above held: the structured `failure` was right, and the string was
     * not the old host-key sentence.
     *
     * A key that reaches a user is the same class of defect as the wrong sentence:
     * it tells them nothing. `looksUntranslated` below is written for this case — it
     * did not exist before — and asserting it here is what would have caught the
     * missing copy on the GUI run rather than in `Frontend quality` afterwards.
     */
    if (looksUntranslated(gate.title)) {
      throw new Error(
        `the headline rendered as a translation key, not a sentence: ${JSON.stringify(gate.title)}`,
      )
    }
  })

  /**
   * Case 2 — the terminal overlay, reached the only way it can be.
   *
   * The gate has to be satisfied before the session runs, which means a real server with
   * a real host key. The seeded `E2E Rejecting` row points at the fixture's second sshd,
   * which authorises a key this row does not hold: the preflight succeeds (the server
   * answers, and its key is trusted into this profile), and the *session* is refused.
   * That refusal is the terminal error overlay's surface.
   *
   * The case does not assert *which* error came back. It asserts the pane said something,
   * because the defect it exists to catch is the blank pane, not any particular wording.
   */
  it('renders a reason in the terminal pane when the session is refused', async () => {
    const label = process.env.GUI_E2E_REJECTING_LABEL
    if (!label) {
      /*
       * Not a skip dressed as a pass, and not a thrown error either: this is a missing
       * precondition, and the evidence records NOT_RUN against the declared gap so the
       * summary shows a PARTIAL rather than counting an unrun case as green.
       */
      notes.push(
        'NOT_RUN post-preflight failure path: GUI_E2E_REJECTING_LABEL is unset ' +
          '(the second sshd or its un-authorised key could not be prepared)',
      )
      return
    }
    await connectThroughCard(label)

    /*
     * ## The overlay has to be *this* host's
     *
     * `TerminalWorkbench` keeps every tab mounted and hides inactive ones with CSS, so a
     * document-wide `querySelector('[data-testid="terminal-error-overlay"]')` is
     * satisfied by the restored local terminal — or by any other tab whose session
     * errored. The case would then pass while the rejecting tab was still `checking`.
     *
     * The overlay already renders the target (`targetLabel` → `user@host:port`), so
     * requiring the seeded port inside its text makes the assertion about the host the
     * spec actually clicked.
     */
    const expectedPort = process.env.GUI_E2E_SSH_PORT_2
    let overlay = null
    try {
      await browser.waitUntil(
        async () =>
          browser.execute(port => {
            const nodes = Array.from(
              document.querySelectorAll('[data-testid="terminal-error-overlay"]'),
            )
            return nodes.some(node => (node.innerText ?? '').includes(`:${port}`))
          }, expectedPort),
        {
          timeout: 60_000,
          interval: 250,
          timeoutMsg:
            'no terminal error overlay for the seeded rejecting host mounted; a pane that shows nothing after a refused connection is the defect this case exists to catch',
        },
      )
      overlay = await browser.execute(port => {
        const node = Array.from(
          document.querySelectorAll('[data-testid="terminal-error-overlay"]'),
        ).find(candidate => (candidate.innerText ?? '').includes(`:${port}`))
        return node ? node.innerText : null
      }, expectedPort)
    } catch (error) {
      throw new Error(`${error.message}; page was ${JSON.stringify(await pageState())}`)
    }

    /*
     * The element existing is the claim; this is the second half — it has to *say*
     * something. An empty overlay would satisfy "the pane decided to show a failure" and
     * still leave the user with nothing to read, which is the blank-pane defect wearing
     * a different shape.
     */
    if (overlay === null || overlay.trim() === '') {
      throw new Error('the error overlay mounted but rendered no text')
    }
  })
})
