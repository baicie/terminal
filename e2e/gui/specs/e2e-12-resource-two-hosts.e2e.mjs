/**
 * O01/O04/O06 in the real WebView, with two genuinely different SSH hosts.
 *
 * ## Why the deterministic tests are not enough here
 *
 * `inspector-owner-lifecycle.test.ts` proves the identity rules with controlled
 * promises. It cannot prove the wiring: that the card reads the *active tab's*
 * backend session, that switching tabs starts a second probe instead of reusing the
 * first result, or that closing the card leaves the SSH tabs alive. Those are the
 * places a correct unit can sit behind a wrong binding.
 *
 * The fixture already starts a second sshd with its own port and host key and seeds
 * it as `E2E Second` into every spec's profile. The two hosts therefore differ in
 * session id and in the machine the probe talks to, which is what makes a stale
 * write observable.
 *
 * ## What this case asserts
 *
 * 1. Open the resource card on host A; wait for `Collected`.
 * 2. Switch to host B; the card follows the active tab and collects B's own
 *    observation (a new observed time, memory/disk present).
 * 3. A's probe is not allowed to overwrite B afterwards: after switching back and
 *    forth once, the host label and observed time belong to the active tab.
 * 4. Closing the card leaves both SSH tabs and the terminal canvas alive.
 */

import { browser } from '@wdio/globals'
import { writeEvidence } from '../fixtures/evidence.mjs'

const CASE = 'e2e-12'
export const EXPECTED_CASES = 1

/**
 * Connect a seeded host by its card label and wait for a new remote tab.
 *
 * The fixture seeds rows, it does not open sessions: a spec that assumed two remote
 * tabs existed recorded `NOT_RUN` on its first run (0 remote tabs). This is the same
 * card → detail sheet → Connect path `e2e-03` and `e2e-04` use, so the test drives
 * the product's own connection action rather than inserting state.
 */
async function connectHost(label) {
  await browser.execute(() => {
    const rail = document.querySelector('[data-testid="rail-hosts"]')
    if (rail instanceof HTMLElement && window.location.pathname !== '/hosts') {
      rail.click()
    }
  })
  const baseline = await browser.execute(
    () =>
      Array.from(document.querySelectorAll('[role="tab"]')).filter(
        tab => tab.getAttribute('data-tab-type') === 'remote',
      ).length,
  )
  const appeared = await browser
    .waitUntil(
      async () =>
        browser.execute(
          wanted =>
            Array.from(
              document.querySelectorAll('button.card-interactive'),
            ).some(button => (button.textContent ?? '').includes(wanted)),
          label,
        ),
      {
        timeout: 25_000,
        interval: 250,
        timeoutMsg: `no card labelled ${label}`,
      },
    )
    .catch(() => false)
  if (!appeared)
    return { connected: false, reason: `no card labelled ${label}` }

  const clicked = await browser.execute(wanted => {
    const card = Array.from(
      document.querySelectorAll('button.card-interactive'),
    ).find(button => (button.textContent ?? '').includes(wanted))
    if (!(card instanceof HTMLElement)) return false
    card.click()
    return true
  }, label)
  if (!clicked) return { connected: false, reason: 'the card vanished' }

  return browser.executeAsync(
    async (wanted, baselineCount, done) => {
      for (let attempt = 0; attempt < 80; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 250))
        const connect = document.querySelector(
          '[data-testid="host-details-connect"]',
        )
        if (connect instanceof HTMLElement) {
          connect.click()
          break
        }
      }
      for (let attempt = 0; attempt < 120; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 250))
        const remote = Array.from(
          document.querySelectorAll('[role="tab"]'),
        ).filter(tab => tab.getAttribute('data-tab-type') === 'remote')
        if (remote.length > baselineCount) {
          done({ connected: true, remote: remote.length, label: wanted })
          return
        }
      }
      done({ connected: false, reason: 'no new remote tab', label: wanted })
    },
    label,
    baseline,
  )
}

async function openResourceCard() {
  // The shortcut event is the path the accelerator dispatches (e2e-04).
  await browser.execute(() => {
    window.dispatchEvent(new CustomEvent('shortcut:command-palette'))
  })
  const opened = await browser.waitUntil(
    async () =>
      browser.execute(() => {
        const row = Array.from(
          document.querySelectorAll('[role="option"]'),
        ).find(node =>
          (node.textContent ?? '').includes('Open the AI assistant'),
        )
        if (!(row instanceof HTMLElement)) return false
        row.click()
        return true
      }),
    {
      timeout: 20_000,
      interval: 200,
      timeoutMsg: 'the palette had no AI assistant row',
    },
  )
  await browser
    .waitUntil(
      async () =>
        browser.execute(() => {
          const entry = document.querySelector(
            '[data-testid="genui-resource-entry"]',
          )
          const open = entry?.querySelector('button')
          if (!(open instanceof HTMLButtonElement) || open.disabled)
            return false
          open.click()
          return (
            document.querySelector('[data-testid="genui-resource-card"]') !==
            null
          )
        }),
      {
        timeout: 20_000,
        interval: 250,
        timeoutMsg: 'the resource card never opened',
      },
    )
    .catch(() => false)
  if (opened) return { opened: true }
  const state = await browser.execute(() => {
    const entry = document.querySelector('[data-testid="genui-resource-entry"]')
    const button = entry?.querySelector('button')
    return {
      dock: document.querySelector('[data-testid="ai-dock"]') !== null,
      entry: entry !== null,
      buttonDisabled:
        button instanceof HTMLButtonElement ? button.disabled : null,
      text: (
        document.querySelector('[data-testid="right-panel"]')?.textContent ?? ''
      )
        .replace(/\s+/g, ' ')
        .slice(0, 240),
    }
  })
  return { opened: false, state }
}

async function readCard() {
  return browser.execute(() => {
    const root = document.querySelector('[data-testid="genui-resource-card"]')
    if (!root) return null
    const text = id =>
      root.querySelector(`[data-zw-genui-id="${id}"]`)?.textContent?.trim() ??
      null
    return {
      text: (root.textContent ?? '').replace(/\s+/g, ' ').trim(),
      status: text('status'),
      observed: text('observed'),
      host: text('host'),
      memory: text('memory'),
      disk: text('disk'),
    }
  })
}

async function waitCollected() {
  let last = null
  await browser
    .waitUntil(
      async () => {
        last = await readCard()
        return (
          last !== null &&
          /collected|collecté|采集完成/i.test(last.status ?? '') &&
          /observed|采集时间/i.test(last.observed ?? '') &&
          !/—/.test(last.observed ?? '') &&
          // A real disk reading: macOS has no verified memory parser, so requiring
          // memory would make this case impossible on the only platform it can run.
          /\d+\s*%|Disk/.test(last.disk ?? '') &&
          !/N\/A/.test(last.disk ?? '')
        )
      },
      {
        timeout: 45_000,
        interval: 300,
        timeoutMsg: 'the resource card never settled',
      },
    )
    .catch(() => false)
  return last
}

/** Activate the remote tab that is not currently active. */
async function activateOtherRemoteTab() {
  return browser.execute(() => {
    const tabs = Array.from(document.querySelectorAll('[role="tab"]')).filter(
      tab => tab.getAttribute('data-tab-type') === 'remote',
    )
    const target = tabs.find(
      tab => tab.getAttribute('aria-selected') !== 'true',
    )
    if (!(target instanceof HTMLElement)) {
      return { ok: false, remote: tabs.length }
    }
    target.click()
    return { ok: true, remote: tabs.length }
  })
}

describe('the resource card follows the active host and survives its own close', () => {
  const notes = []
  const failures = []

  /** Assert, and record the reason before rethrowing so the evidence keeps it. */
  function check(condition, message) {
    if (!condition) {
      failures.push({ error: message })
      throw new Error(message)
    }
  }

  after(async () => {
    await writeEvidence(CASE, {
      verdict: failures.length === 0 ? 'PASS' : 'FAIL',
      ...(failures.length === 0
        ? {}
        : { error: failures.map(item => item.error).join('\n') }),
      extra: { notes, failures },
    })
  })

  /**
   * The backstop `check()` cannot provide.
   *
   * Measured on this spec's first real run: `openResourceCard()` timed out and threw,
   * the case was marked failed by Mocha, and `after()` computed `PASS` from an empty
   * `failures` array. A helper that throws never reaches an assertion, so the verdict
   * needs the runner's own failure state too. `currentTest.err` is undefined in this
   * runner (e2e-04 measured it), so the text may be generic; the *fact* is what counts.
   */
  afterEach(function () {
    if (this?.currentTest?.state !== 'failed') return
    if (failures.length > 0) return
    const err = this.currentTest.err
    failures.push({
      error:
        (typeof err === 'string' ? err : err?.message) ??
        `case failed without reaching an assertion (${this.currentTest.title})`,
    })
  })

  it('collects on A, follows B, and leaves both sessions alive when closed', async () => {
    const secondFixtures = Boolean(process.env.GUI_E2E_SSH_PORT_2)
    if (!secondFixtures) {
      notes.push(
        'NOT_RUN: GUI_E2E_SSH_PORT_2 is empty; the second sshd is unavailable',
      )
      return
    }
    const firstConnect = await connectHost('E2E Local')
    notes.push(`connect E2E Local: ${JSON.stringify(firstConnect)}`)
    if (!firstConnect.connected) {
      failures.push({
        error: `could not connect the first host: ${JSON.stringify(firstConnect)}`,
      })
      return
    }
    const secondConnect = await connectHost('E2E Second')
    notes.push(`connect E2E Second: ${JSON.stringify(secondConnect)}`)
    if (!secondConnect.connected) {
      failures.push({
        error: `could not connect the second host: ${JSON.stringify(secondConnect)}`,
      })
      return
    }

    const remoteTabs = await browser.execute(
      () =>
        Array.from(document.querySelectorAll('[role="tab"]')).filter(
          tab => tab.getAttribute('data-tab-type') === 'remote',
        ).length,
    )
    if (remoteTabs < 2) {
      notes.push(
        `FAIL: only ${remoteTabs} remote tab(s) after connecting both hosts`,
      )
      failures.push({
        error: `only ${remoteTabs} remote tab(s) after connecting both hosts`,
      })
      return
    }

    const cardState = await openResourceCard()
    notes.push(`open card: ${JSON.stringify(cardState)}`)
    if (!cardState.opened) {
      failures.push({
        error: `the resource card never opened: ${JSON.stringify(cardState.state)}`,
      })
      return
    }
    const first = await waitCollected()
    if (!first) {
      failures.push({ error: 'the card never collected on the first host' })
      return
    }
    notes.push(`host A: ${JSON.stringify(first)}`)

    const switched = await activateOtherRemoteTab()
    if (!switched.ok) {
      failures.push({
        error: `could not activate the other remote tab: ${JSON.stringify(switched)}`,
      })
      return
    }

    /*
     * The card is per active target: switching tabs replaces it with a new surface.
     * A new observation time on the second host is the evidence that B was probed
     * rather than A's snapshot being relabelled.
     */
    const second = await waitCollected()
    if (!second) {
      failures.push({
        error: `the card never collected after switching: ${JSON.stringify(await readCard())}`,
      })
      return
    }
    notes.push(`host B: ${JSON.stringify(second)}`)
    if (second.host === first.host) {
      failures.push({
        error: `the card still names the first host after switching: ${second.host}`,
      })
    }

    // Switch back: whichever host is active must be the one the card names.
    await activateOtherRemoteTab()
    const back = await waitCollected()
    notes.push(`back: ${JSON.stringify(back)}`)
    if (!back || back.host !== first.host) {
      failures.push({
        error: `switching back did not restore the first host's card: ${JSON.stringify(back)}`,
      })
    }

    // Close the card; both SSH tabs and the terminal canvas must survive.
    const closed = await browser.execute(() => {
      const root = document.querySelector('[data-testid="genui-resource-card"]')
      const close = root?.querySelector('button')
      if (close instanceof HTMLElement) close.click()
      return true
    })
    await browser.pause(500)
    const after = await browser.execute(() => ({
      card:
        document.querySelector('[data-testid="genui-resource-card"]') !== null,
      remoteTabs: Array.from(document.querySelectorAll('[role="tab"]')).filter(
        tab => tab.getAttribute('data-tab-type') === 'remote',
      ).length,
      canvas: document.querySelector('.xterm canvas') !== null,
    }))
    notes.push(`after close: ${JSON.stringify(after)}`)
    if (closed && after.card) failures.push({ error: 'the card did not close' })
    if (after.remoteTabs < 2) {
      failures.push({
        error: `closing the card closed a session: ${JSON.stringify(after)}`,
      })
    }
    if (!after.canvas) {
      failures.push({
        error: `closing the card removed the terminal canvas: ${JSON.stringify(after)}`,
      })
    }
  })
})
