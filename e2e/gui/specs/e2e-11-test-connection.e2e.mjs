// C1 — the saved-host Test Connection action through the real GUI.
//
// This is deliberately a GUI case, not another launcher unit test: the button
// lives in the edit dialog, and the contract includes not creating a tab or a
// persistent session. The SSH daemon and host row are the harness fixture.
import { browser } from '@wdio/globals'
import { writeEvidence } from '../fixtures/evidence.mjs'

const CASE = 'e2e-11'
export const EXPECTED_CASES = 1

const observations = []
const caseFailures = []
let setupFailure = null
let skippedReason = null

afterEach(function () {
  if (this.currentTest?.state !== 'failed') return
  const error = this.currentTest.err
  caseFailures.push(
    `${this.currentTest.title}: ${
      error instanceof Error ? error.message : String(error)
    }`,
  )
})

async function goTo(route) {
  await browser.execute(target => {
    window.history.pushState({}, '', target)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, route)
  await browser.pause(500)
}

async function waitForTestId(testId, timeout = 20_000) {
  try {
    await browser.waitUntil(
      async () =>
        browser.execute(
          id => Boolean(document.querySelector(`[data-testid="${id}"]`)),
          testId,
        ),
      { timeout, interval: 150 },
    )
    return true
  } catch {
    return false
  }
}

async function tabCounts() {
  return browser.execute(() => ({
    total: document.querySelectorAll('[role="tab"]').length,
    remote: document.querySelectorAll(
      '[role="tab"][data-tab-type="remote"]',
    ).length,
  }))
}

async function summaryText() {
  return browser.execute(
    () =>
      document.querySelector('[data-testid="host-form-summary"]')?.textContent ??
      '',
  )
}

async function testConnectionOutcome() {
  return browser.waitUntil(
    async () =>
      browser.execute(() => {
        const ids = [
          'host-test-connection-success',
          'host-test-connection-error',
          'host-test-connection-timeout',
          'host-test-connection-validation',
          'host-test-connection-cleanup-error',
        ]
        return (
          ids.find(id => document.querySelector(`[data-testid="${id}"]`)) ?? null
        )
      }),
    { timeout: 60_000, interval: 250 },
  )
}

describe('C1 — saved host Test Connection in the real GUI', () => {
  before(async () => {
    try {
      await browser.setWindowSize(1440, 900)
      await browser
        .$('[data-testid="activity-rail"]')
        .waitForExist({ timeout: 20_000 })
      if (!process.env.GUI_E2E_SSH_PORT) {
        skippedReason = 'no SSH fixture in this run'
      }
    } catch (error) {
      setupFailure = error
      throw error
    }
  })

  it('tests the seeded saved host without creating a tab or session', async () => {
    if (skippedReason) {
      observations.push(`NOT_RUN: ${skippedReason}`)
      return
    }

    await goTo('/hosts')
    const cardAppeared = await browser
      .waitUntil(
        async () =>
          browser.execute(() =>
            Array.from(document.querySelectorAll('button.card-interactive')).some(
              button => (button.textContent ?? '').includes('E2E Local'),
            ),
          ),
        { timeout: 20_000, interval: 250 },
      )
      .catch(() => false)
    if (!cardAppeared) throw new Error('the seeded E2E Local host card did not appear')

    await browser.execute(() => {
      const card = Array.from(
        document.querySelectorAll('button.card-interactive'),
      ).find(button => (button.textContent ?? '').includes('E2E Local'))
      card?.click()
    })
    if (!(await waitForTestId('host-details-panel'))) {
      throw new Error('the host detail panel did not open')
    }
    const editClicked = await browser.execute(() => {
      const panel = document.querySelector('[data-testid="host-details-panel"]')
      if (!panel) return false
      const edit = Array.from(panel.querySelectorAll('button')).find(button =>
        (button.textContent ?? '').trim().toLowerCase() === 'edit',
      )
      if (!(edit instanceof HTMLElement)) return false
      edit.click()
      return true
    })
    if (!editClicked) throw new Error('the host Edit action was not reachable')
    if (!(await waitForTestId('host-test-connection-button'))) {
      throw new Error('the Test Connection button did not render')
    }

    const before = await tabCounts()
    const target = await summaryText()
    // The summary prints `user@host:port`; evidence must not carry the developer's
    // account name. Keep the host:port half, which is what the assertion needs.
    const targetAddress = target.match(/@([\w.-]+:\d+)/)?.[1] ?? null
    await browser.execute(() => {
      const button = document.querySelector(
        '[data-testid="host-test-connection-button"]',
      )
      if (button instanceof HTMLElement) button.click()
    })

    const outcome = await testConnectionOutcome().catch(() => null)
    const after = await tabCounts()
    const summary = await summaryText()
    observations.push(
      JSON.stringify({
        targetAddress,
        outcome,
        tabsBefore: before,
        tabsAfter: after,
        summaryTail: summary
          .replace(/[A-Za-z0-9._-]+@([\w.-]+:\d+)/g, '[user]@$1')
          .slice(0, 500),
      }),
    )

    if (!outcome) throw new Error('Test Connection did not settle')
    if (outcome !== 'host-test-connection-success') {
      throw new Error(`Test Connection ended as ${outcome}: ${summary.slice(0, 500)}`)
    }
    if (before.total !== after.total || before.remote !== after.remote) {
      throw new Error(
        `Test Connection changed tabs: before=${JSON.stringify(before)} after=${JSON.stringify(after)}`,
      )
    }
  })

  after(async () => {
    const failures = [...caseFailures]
    if (setupFailure) {
      failures.push(
        `setup: ${
          setupFailure instanceof Error
            ? setupFailure.message
            : String(setupFailure)
        }`,
      )
    }
    const verdict =
      failures.length > 0 ? 'FAIL' : skippedReason ? 'PARTIAL' : 'PASS'
    await writeEvidence(CASE, {
      verdict,
      notes: observations.join('\n'),
      error: failures.length > 0 ? failures.join('\n') : undefined,
      extra: {
        observations,
        sshFixture: Boolean(process.env.GUI_E2E_SSH_PORT),
        skippedReason,
        gaps: skippedReason
          ? [{ id: 'no-ssh-fixture', reason: skippedReason }]
          : [],
      },
    })
    if (failures.length > 0) throw new Error(failures.join('\n'))
  })
})
