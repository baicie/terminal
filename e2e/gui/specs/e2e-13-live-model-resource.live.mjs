/**
 * B2 — one real model → tool → SSH → native GenUI correlation.
 *
 * This spec is opt-in and is not matched by the default `.e2e.mjs` glob. It needs a
 * real provider and the seeded Vault from the GUI runner:
 *
 *   GUI_E2E_LIVE_MODEL=1
 *   TERMINAL_REAL_MODEL_ENDPOINT=...
 *   TERMINAL_REAL_MODEL_ID=...
 *   TERMINAL_REAL_MODEL_KEY=...
 *   node scripts/run-gui-e2e.mjs \
 *     --spec ./specs/e2e-13-live-model-resource.live.mjs
 *
 * Missing variables are recorded as NOT_RUN. The key and Vault password never enter
 * evidence, notes or console output.
 */
import { browser } from '@wdio/globals'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { writeEvidence } from '../fixtures/evidence.mjs'
import { fillInput } from '../fixtures/driver.mjs'

const CASE = 'e2e-13'
export const EXPECTED_CASES = 1

const REQUIRED_TRACE = [
  'provider.tool_call',
  'tool.bound_owner',
  'ssh.probe.start',
  'ssh.probe.result',
  'surface.commit',
]

async function connectHost(label) {
  await browser.execute(() => {
    const rail = document.querySelector('[data-testid="rail-hosts"]')
    if (rail instanceof HTMLElement) rail.click()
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
      { timeout: 25_000, interval: 250 },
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

async function unlockVault(password) {
  /*
   * Vaults is a deep-linkable advanced route, not a rail or palette item. Drive
   * the router through its public URL, then the normal locked-state UI unlocks it.
   */
  await browser.execute(() => {
    window.history.pushState({}, '', '/vaults')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  const locked = await browser
    .waitUntil(
      async () =>
        browser.execute(
          () => document.querySelector('#unlock-password') !== null,
        ),
      { timeout: 15_000, interval: 200 },
    )
    .catch(() => false)
  if (!locked) {
    const state = await browser.execute(() => ({
      path: window.location.pathname,
      create: document.querySelector('#create-password') !== null,
      alert: document.querySelector('[role="alert"]')?.textContent ?? null,
    }))
    return { unlocked: false, reason: 'no unlock field', state }
  }
  await fillInput(browser, '#unlock-password', password)
  await browser
    .waitUntil(
      async () =>
        browser.execute(() => {
          const button = Array.from(document.querySelectorAll('button')).find(
            candidate =>
              /unlock|déverrouiller|解锁/i.test(candidate.textContent ?? ''),
          )
          return button instanceof HTMLButtonElement && !button.disabled
        }),
      { timeout: 10_000, interval: 200 },
    )
    .catch(() => false)
  await browser.execute(() => {
    const button = Array.from(document.querySelectorAll('button')).find(
      candidate =>
        /unlock|déverrouiller|解锁/i.test(candidate.textContent ?? ''),
    )
    if (button instanceof HTMLElement) button.click()
  })
  const unlocked = await browser
    .waitUntil(
      async () =>
        browser.execute(
          () => document.querySelector('#unlock-password') === null,
        ),
      { timeout: 20_000, interval: 250 },
    )
    .catch(() => false)
  const error = unlocked
    ? null
    : await browser.execute(
        () =>
          document.querySelector('[role="alert"]')?.textContent?.trim() ?? null,
      )
  await browser.execute(() => {
    const rail = document.querySelector('[data-testid="rail-terminal"]')
    if (rail instanceof HTMLElement) rail.click()
  })
  return { unlocked, error }
}

async function openAiDock() {
  await browser.execute(() =>
    window.dispatchEvent(new CustomEvent('shortcut:command-palette')),
  )
  const opened = await browser
    .waitUntil(
      async () =>
        browser.execute(() => {
          const row = Array.from(
            document.querySelectorAll('[role="option"]'),
          ).find(node =>
            /AI assistant|assistant IA|AI 助手/i.test(node.textContent ?? ''),
          )
          if (!(row instanceof HTMLElement)) return false
          row.click()
          return true
        }),
      { timeout: 20_000, interval: 200 },
    )
    .catch(() => false)
  if (!opened) return { opened: false }
  const dock = await browser
    .waitUntil(
      async () =>
        browser.execute(
          () => document.querySelector('[data-testid="ai-dock"]') !== null,
        ),
      { timeout: 10_000, interval: 200 },
    )
    .catch(() => false)
  return { opened: dock }
}

async function startInspection() {
  const ready = await browser
    .waitUntil(
      async () =>
        browser.execute(() => {
          const button = document.querySelector(
            '[data-conversation-action="inspect"]',
          )
          return button instanceof HTMLButtonElement && !button.disabled
        }),
      { timeout: 30_000, interval: 250 },
    )
    .catch(() => false)
  if (!ready) return false
  const clicked = await browser.execute(() => {
    const button = document.querySelector('[data-conversation-action="inspect"]')
    if (!(button instanceof HTMLElement)) return false
    button.click()
    return true
  })
  return clicked
}

async function readLiveCard() {
  return browser.execute(() => {
    const roots = Array.from(
      document.querySelectorAll(
        '[data-testid="genui-live-resource"], [data-testid="conversation-report-card"]',
      ),
    )
    const root = roots.at(-1)
    if (!(root instanceof HTMLElement)) return null
    const style = getComputedStyle(root)
    if (style.display === 'none' || root.classList.contains('hidden'))
      return null
    const correlationId = root.getAttribute('data-correlation-id')
    if (!correlationId) return null
    const text = id =>
      root.querySelector(`[data-zw-genui-id="${id}"]`)?.textContent?.trim() ??
      null
    return {
      correlationId,
      digest: root.getAttribute('data-snapshot-digest') ?? '',
      host: text('host'),
      observed: text('observed'),
      status: text('status'),
      text: (root.textContent ?? '').replace(/\s+/g, ' ').trim(),
    }
  })
}

async function waitForLiveCard() {
  let last = null
  const ready = await browser
    .waitUntil(
      async () => {
        last = await readLiveCard()
        return last !== null
      },
      { timeout: 120_000, interval: 500 },
    )
    .catch(() => false)
  return { ready, card: last }
}

async function readTrace() {
  return browser.execute(() =>
    (window.__zeusLiveGenUiTrace ?? []).map(event => ({ ...event })),
  )
}

async function waitForAnswer() {
  return browser
    .waitUntil(
      async () =>
        browser.execute(
          () =>
            document.querySelector(
              '[data-conversation-turn][data-phase="done"]',
            ) !== null &&
            (
              document.querySelector('[data-testid="ai-answer"]')
                ?.textContent ?? ''
            ).trim().length > 0,
        ),
      { timeout: 120_000, interval: 500 },
    )
    .catch(() => false)
}

async function sendFollowUp(question) {
  return browser.execute(text => {
    const input = document.querySelector('[data-conversation-draft]')
    if (!(input instanceof HTMLTextAreaElement)) return false
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )?.set
    setter?.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    const send = document.querySelector('[data-conversation-action="send"]')
    if (!(send instanceof HTMLButtonElement) || send.disabled) return false
    send.click()
    return true
  }, question)
}

async function conversationSnapshot() {
  return browser.execute(() => ({
    turns: Array.from(
      document.querySelectorAll('[data-conversation-turn]'),
    ).map(turn => ({
      phase: turn.getAttribute('data-phase'),
      text: (turn.textContent ?? '').replace(/\s+/g, ' ').trim(),
    })),
    reports: Array.from(
      document.querySelectorAll('[data-testid="conversation-report-card"]'),
    ).map(card => ({
      correlationId: card.getAttribute('data-correlation-id'),
      digest: card.getAttribute('data-snapshot-digest'),
      text: (card.textContent ?? '').replace(/\s+/g, ' ').trim(),
    })),
  }))
}

async function waitForConversationIdle() {
  return browser
    .waitUntil(
      async () =>
        browser.execute(() => {
          const turns = Array.from(
            document.querySelectorAll('[data-conversation-turn]'),
          )
          return (
            turns.length >= 3 &&
            turns.every(turn =>
              ['done', 'failed', 'stopped'].includes(
                turn.getAttribute('data-phase') ?? '',
              ),
            )
          )
        }),
      { timeout: 120_000, interval: 500 },
    )
    .catch(() => false)
}

async function readAnswers() {
  return browser.execute(() =>
    Array.from(document.querySelectorAll('[data-testid="ai-answer"]')).map(
      node => (node.textContent ?? '').trim(),
    ),
  )
}

async function refreshLiveCard(previousObserved) {
  const clicked = await browser.execute(() => {
    const button = document.querySelector('[data-conversation-action="inspect"]')
    if (!(button instanceof HTMLElement)) return false
    button.click()
    return true
  })
  if (!clicked) return { refreshed: false, reason: 'no inspect control' }
  let last = null
  const refreshed = await browser
    .waitUntil(
      async () => {
        const card = await readLiveCard()
        last = card
        return (
          card !== null &&
          /collected|collecté|采集完成/i.test(card.status ?? '') &&
          card.observed !== null &&
          !/—/.test(card.observed) &&
          card.observed !== previousObserved
        )
      },
      { timeout: 45_000, interval: 500 },
    )
    .catch(() => false)
  return { refreshed, card: last }
}

async function closeDock() {
  const clicked = await browser.execute(() => {
    const dock = document.querySelector('[data-testid="ai-dock"]')
    const close =
      dock?.querySelector('[data-conversation-action="close"]') ??
      Array.from(dock?.querySelectorAll('button') ?? []).find(candidate =>
        /close|fermer|关闭/i.test(candidate.getAttribute('aria-label') ?? ''),
      )
    if (!(close instanceof HTMLElement)) return false
    close.click()
    return true
  })
  if (!clicked) return { closed: false, reason: 'no close control' }
  await browser.pause(800)
  return browser.execute(() => ({
    closed: document.querySelector('[data-testid="ai-dock"]') === null,
    canvas: document.querySelector('.xterm canvas') !== null,
    focusTerminal:
      document.activeElement?.classList.contains('xterm-helper-textarea') ??
      false,
    remoteTabs: Array.from(document.querySelectorAll('[role="tab"]')).filter(
      tab => tab.getAttribute('data-tab-type') === 'remote',
    ).length,
  }))
}

describe('a real model drives one native GenUI resource surface', () => {
  const notes = []
  const failures = []

  function check(condition, message) {
    if (!condition) {
      failures.push({ error: message })
      throw new Error(message)
    }
  }

  after(async () => {
    const notRun = notes.some(note => /\bNOT_RUN\b/.test(note))
    await writeEvidence(CASE, {
      verdict: failures.length > 0 ? 'FAIL' : notRun ? 'NOT_RUN' : 'PASS',
      ...(failures.length === 0
        ? {}
        : { error: failures.map(item => item.error).join('\n') }),
      extra: {
        notes,
        failures,
        ...(notRun
          ? {
              reason: notes.filter(note => /\bNOT_RUN\b/.test(note)).join('; '),
            }
          : {}),
      },
    })
  })

  afterEach(function () {
    if (this?.currentTest?.state !== 'failed' || failures.length > 0) return
    const error = this.currentTest.err
    failures.push({
      error:
        (typeof error === 'string' ? error : error?.message) ??
        `case failed without reaching an assertion (${this.currentTest.title})`,
    })
  })

  it('shares one correlation from provider through SSH to the native surface', async () => {
    if (process.env.GUI_E2E_LIVE_MODEL !== '1') {
      notes.push('NOT_RUN: GUI_E2E_LIVE_MODEL is not 1')
      return
    }
    if (process.env.GUI_E2E_LIVE_MODEL_READY !== '1') {
      notes.push('NOT_RUN: the live-model profile was not seeded')
      return
    }
    const vaultPassword = process.env.GUI_E2E_LIVE_MODEL_VAULT_PASSWORD
    if (!vaultPassword) {
      notes.push('NOT_RUN: GUI_E2E_LIVE_MODEL_VAULT_PASSWORD is empty')
      return
    }

    const unlock = await unlockVault(vaultPassword)
    notes.push(`vault unlock: ${JSON.stringify(unlock)}`)
    check(
      unlock.unlocked,
      `the isolated Vault did not unlock: ${JSON.stringify(unlock)}`,
    )

    const connection = await connectHost('E2E Local')
    notes.push(`connect: ${JSON.stringify(connection)}`)
    check(
      connection.connected,
      `the seeded host did not connect: ${JSON.stringify(connection)}`,
    )

    const dock = await openAiDock()
    notes.push(`dock: ${JSON.stringify(dock)}`)
    check(dock.opened, 'the AI dock did not open')
    const wideLayout = await browser.execute(() => {
      const panel = document.querySelector('[data-testid="right-panel"]')
      if (!(panel instanceof HTMLElement)) return null
      return {
        width: getComputedStyle(panel).width,
        presentation: panel.getAttribute('data-presentation'),
      }
    })
    notes.push(`wide layout: ${JSON.stringify(wideLayout)}`)
    check(wideLayout?.width === '300px', 'the AI dock is not 300 px wide')
    check(
      wideLayout?.presentation === 'column',
      'the wide AI dock is not a column',
    )
    /*
     * The 60-column floor depends on the measured cell width, not on a fixed
     * 800px viewport. Try progressively narrower windows and require the dock to
     * become an overlay once the shell cannot afford a 300px column.
     */
    let narrowLayout = null
    for (const width of [800, 720, 640]) {
      await browser.setWindowSize(width, 800)
      const overlaid = await browser
        .waitUntil(
          async () => {
            narrowLayout = await browser.execute(() => {
              const panel = document.querySelector(
                '[data-testid="right-panel"]',
              )
              if (!(panel instanceof HTMLElement)) return null
              return {
                width: getComputedStyle(panel).width,
                presentation: panel.getAttribute('data-presentation'),
                innerWidth: window.innerWidth,
              }
            })
            return narrowLayout?.presentation === 'overlay'
          },
          { timeout: 5_000, interval: 200 },
        )
        .catch(() => false)
      if (overlaid) break
    }
    notes.push(`narrow layout: ${JSON.stringify(narrowLayout)}`)
    check(narrowLayout?.width === '300px', 'the narrow AI dock is not 300 px wide')
    check(
      narrowLayout?.presentation === 'overlay',
      'the narrow AI dock did not switch to overlay',
    )
    await browser.setWindowSize(1200, 800)
    await browser.pause(500)

    const selected = await startInspection()
    notes.push(`resource action: ${selected}`)
    check(selected, 'the resource action did not start an inspection')

    const live = await waitForLiveCard()
    notes.push(`live card: ${JSON.stringify(live.card)}`)
    check(
      live.ready && live.card,
      'the live resource surface never became visible',
    )
    check(
      /^[0-9a-f]{64}$/i.test(live.card.digest),
      `the surface digest is not a 64-hex digest: ${live.card.digest}`,
    )

    const trace = await readTrace()
    const matching = trace.filter(
      event => event.correlationId === live.card.correlationId,
    )
    notes.push(
      `trace types: ${JSON.stringify(matching.map(event => event.type))}`,
    )
    for (const type of REQUIRED_TRACE) {
      check(
        matching.some(event => event.type === type),
        `the correlation has no ${type} trace event`,
      )
    }
    const commit = matching.find(event => event.type === 'surface.commit')
    check(
      commit?.snapshotDigest === live.card.digest,
      `the commit digest does not match the DOM: ${JSON.stringify(commit)}`,
    )

    const answered = await waitForAnswer()
    notes.push(`answer: ${answered}`)
    check(answered, 'the explanation pass produced no answer')

    /*
     * A normal follow-up is not a resource tool turn. It must answer from the
     * existing report, must not call the tool again, and must leave that report
     * byte-for-byte where it was.
     */
    const reportsBeforeFollowUp = await conversationSnapshot()
    const toolCallsBefore = (await readTrace()).filter(
      event => event.type === 'provider.tool_call',
    ).length
    const followUp = await sendFollowUp('How much disk space was free?')
    notes.push(`follow-up started: ${followUp}`)
    check(followUp, 'the ordinary follow-up did not start')
    const followUpDone = await browser
      .waitUntil(
        async () =>
          (await conversationSnapshot()).turns.filter(
            turn => turn.phase === 'done',
          ).length >= 2,
        { timeout: 120_000, interval: 500 },
      )
      .catch(() => false)
    notes.push(`follow-up done: ${followUpDone}`)
    check(followUpDone, 'the ordinary follow-up produced no answer')
    const afterFollowUp = await conversationSnapshot()
    const toolCallsAfter = (await readTrace()).filter(
      event => event.type === 'provider.tool_call',
    ).length
    check(
      toolCallsAfter === toolCallsBefore,
      'an ordinary follow-up requested the resource tool',
    )
    check(
      reportsBeforeFollowUp.reports.length === afterFollowUp.reports.length,
      'a normal follow-up changed the report list',
    )
    check(
      reportsBeforeFollowUp.reports.every(
        (report, index) =>
          report.correlationId === afterFollowUp.reports[index]?.correlationId &&
          report.digest === afterFollowUp.reports[index]?.digest &&
          report.text === afterFollowUp.reports[index]?.text,
      ),
      'a normal follow-up changed an existing report',
    )
    const answers = await readAnswers()
    const followUpAnswer = answers.at(-1) ?? ''
    notes.push(`follow-up answer: ${JSON.stringify(followUpAnswer)}`)
    check(followUpAnswer.length > 0, 'the follow-up returned an empty answer')
    check(
      /(10\.5|217\.8|218|228\.3|228|5%)/i.test(followUpAnswer),
      'the follow-up answer did not contain the measured disk value',
    )

    // The UI prints observation time at second precision; leave the previous second
    // before clicking so a successful refresh is visible in the DOM as well as trace.
    await browser.pause(1_200)
    const refreshed = await refreshLiveCard(live.card.observed)
    notes.push(`refresh: ${JSON.stringify(refreshed)}`)
    check(
      refreshed.refreshed,
      `the live surface did not refresh: ${JSON.stringify(refreshed)}`,
    )
    const afterRefresh = await readTrace()
    const refreshTrace = afterRefresh.filter(
      event => event.correlationId === refreshed.card?.correlationId,
    )
    check(
      refreshTrace.some(event => event.type === 'provider.tool_call'),
      'the new inspection did not request the tool',
    )
    const latestCommit = refreshTrace
      .filter(event => event.type === 'surface.commit')
      .at(-1)
    check(
      latestCommit?.snapshotDigest === refreshed.card?.digest,
      `the resample commit does not match the new card: ${JSON.stringify(latestCommit)}`,
    )
    const reportCount = await browser.execute(
      () =>
        document.querySelectorAll('[data-testid="conversation-report-card"]')
          .length,
    )
    notes.push(`reports after resample: ${reportCount}`)
    check(reportCount >= 2, 'the earlier report was not preserved')
    const idle = await waitForConversationIdle()
    notes.push(`conversation idle: ${idle}`)
    check(idle, 'the conversation did not settle after the resample')
    const screenshotDir = path.resolve(
      process.cwd(),
      'artifacts/e2e-13/screens',
    )
    mkdirSync(screenshotDir, { recursive: true })
    const screenshot = path.join(
      screenshotDir,
      `e2e-13-live-model-${Date.now()}.png`,
    )
    const reportCards = await browser.$$(
      '[data-testid="conversation-report-card"]',
    )
    await reportCards.at(-1)?.scrollIntoView()
    await browser.pause(300)
    await browser.saveScreenshot(screenshot)
    notes.push(`live screenshot: ${screenshot}`)

    const closed = await closeDock()
    notes.push(`after close: ${JSON.stringify(closed)}`)
    check(closed.closed, 'the AI dock did not close')
    check(closed.canvas, 'closing the AI dock removed the terminal canvas')
    check(
      closed.focusTerminal,
      'closing the AI dock did not return focus to the terminal',
    )
    check(closed.remoteTabs >= 1, 'closing the AI dock closed the SSH tab')
  })
})
