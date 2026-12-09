/**
 * D3 — read-only processes and logs in the real WebView over a real SSH fixture.
 *
 * The unit tests prove parsers and limits. This case proves the wiring: the AI
 * dock reads the active SSH session, the fixed process/log probes run on the host,
 * and the returned rows reach the GenUI Table/LogViewer without using the model.
 */

import { browser } from '@wdio/globals'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { writeEvidence } from '../fixtures/evidence.mjs'

const CASE = 'e2e-14'
export const EXPECTED_CASES = 1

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

async function openDock() {
  return browser.executeAsync(async done => {
    window.dispatchEvent(new CustomEvent('shortcut:command-palette'))
    for (let attempt = 0; attempt < 80; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 250))
      const row = Array.from(document.querySelectorAll('[role="option"]')).find(
        node => (node.textContent ?? '').includes('Open the AI assistant'),
      )
      if (row instanceof HTMLElement) {
        row.click()
        for (let wait = 0; wait < 80; wait += 1) {
          await new Promise(resolve => setTimeout(resolve, 250))
          if (document.querySelector('[data-testid="ai-dock"]')) {
            done({ opened: true })
            return
          }
        }
        done({ opened: false, reason: 'the AI dock did not mount' })
        return
      }
    }
    done({ opened: false, reason: 'the palette had no AI assistant row' })
  })
}

async function openExistingTools() {
  const alreadyOpen = await browser.execute(
    () => document.querySelector('[data-testid="genui-diagnostics-entry"]') !== null,
  )
  if (alreadyOpen) return true
  const ready = await browser
    .waitUntil(
      async () =>
        browser.execute(
          () =>
            document.querySelector(
              '[data-testid="ai-dock"] [data-conversation-action="more"]',
            ) !== null,
        ),
      { timeout: 15_000, interval: 200 },
    )
    .catch(() => false)
  if (!ready) return false
  const openedMenu = await browser.execute(() => {
    const button = document.querySelector(
      '[data-testid="ai-dock"] [data-conversation-action="more"]',
    )
    if (!(button instanceof HTMLElement)) return false
    button.click()
    return true
  })
  if (!openedMenu) return false
  const selected = await browser
    .waitUntil(
      async () =>
        browser.execute(() => {
          const item = document.querySelector(
            '[data-conversation-action="tools"]',
          )
          if (!(item instanceof HTMLElement)) return false
          item.click()
          return true
        }),
      { timeout: 10_000, interval: 200 },
    )
    .catch(() => false)
  return selected
}

async function clickDiagnostics(view) {
  return browser.execute(wanted => {
    const button = document.querySelector(
      `[data-testid="genui-diagnostics-${wanted}"]`,
    )
    if (!(button instanceof HTMLButtonElement) || button.disabled) {
      return { clicked: false, disabled: button?.disabled ?? null }
    }
    button.click()
    return { clicked: true }
  }, view)
}

async function waitForDiagnosticsReady() {
  return browser
    .waitUntil(
      async () =>
        browser.execute(() => {
          const button = document.querySelector(
            '[data-testid="genui-diagnostics-processes"]',
          )
          return (
            button instanceof HTMLButtonElement && button.disabled === false
          )
        }),
      {
        timeout: 30_000,
        interval: 250,
        timeoutMsg:
          'the diagnostics entry never received an active SSH session',
      },
    )
    .catch(() => false)
}

async function readDiagnostics() {
  return browser.execute(() => {
    const root = document.querySelector(
      '[data-testid="genui-diagnostics-card"]',
    )
    if (!root) return null
    const grid = root.querySelector('zw-data-grid')
    const shadow = grid?.shadowRoot
    const text = id =>
      root.querySelector(`[data-zw-genui-id="${id}"]`)?.textContent?.trim() ??
      null
    return {
      text: (root.textContent ?? '').replace(/\s+/g, ' ').trim(),
      status: text('status'),
      observed: text('observed'),
      host: text('host'),
      summary: text('summary'),
      table: root.querySelector('[data-zw-genui="table"]') !== null,
      rows: Math.max(
        root.querySelectorAll('[data-slot="data-grid-row"]').length,
        Number(grid?.getAttribute('data-row-count') ?? 0),
        shadow?.querySelectorAll('[data-slot="data-grid-row"]').length ?? 0,
      ),
      logs: root.querySelector('[data-zw-genui="log-viewer"]') !== null,
      logEntries: Math.max(
        root.querySelectorAll('[data-log-id]').length,
        shadow?.querySelectorAll('[data-log-id]').length ?? 0,
      ),
    }
  })
}

async function waitDiagnostics(view) {
  let last = null
  let settled = false
  await browser
    .waitUntil(
      async () => {
        last = await readDiagnostics()
        return (
          last !== null &&
          /collected|collecté|采集完成/i.test(last.status ?? '') &&
          (view === 'processes'
            ? last.table && last.rows >= 1
            : last.logs &&
              (process.platform !== 'darwin' || last.logEntries >= 1))
        )
      },
      {
        timeout: 45_000,
        interval: 300,
        timeoutMsg: `the ${view} diagnostics never settled`,
      },
    )
    .then(() => {
      settled = true
    })
    .catch(() => false)
  return settled ? last : null
}

describe('the AI dock exposes read-only process and log diagnostics', () => {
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
    const err = this.currentTest.err
    failures.push({
      error:
        (typeof err === 'string' ? err : err?.message) ??
        `case failed without reaching an assertion (${this.currentTest.title})`,
    })
  })

  it('reads processes and logs over SSH and leaves the terminal alive', async () => {
    if (!process.env.GUI_E2E_SSH_PORT) {
      notes.push('NOT_RUN: GUI_E2E_SSH_PORT is empty')
      return
    }
    const connected = await connectHost('E2E Local')
    notes.push(`connect: ${JSON.stringify(connected)}`)
    if (!connected.connected) {
      failures.push({
        error: `could not connect: ${JSON.stringify(connected)}`,
      })
      return
    }

    const dock = await openDock()
    notes.push(`dock: ${JSON.stringify(dock)}`)
    if (!dock.opened) {
      failures.push({
        error: `could not open the AI dock: ${JSON.stringify(dock)}`,
      })
      return
    }
    const tools = await openExistingTools()
    notes.push(`existing tools: ${tools}`)
    check(tools, 'the existing tools view did not open')

    const ready = await waitForDiagnosticsReady()
    notes.push(`diagnostics ready: ${ready}`)
    check(ready, 'the diagnostics entry never received an active SSH session')
    const processesButton = await clickDiagnostics('processes')
    notes.push(`processes click: ${JSON.stringify(processesButton)}`)
    check(
      processesButton.clicked,
      'the process diagnostics button was disabled',
    )
    const processes = await waitDiagnostics('processes')
    notes.push(`processes: ${JSON.stringify(processes)}`)
    check(processes !== null, 'the process diagnostics never rendered')
    check(processes.table, 'the process diagnostics had no Table')
    check(processes.rows >= 1, 'the process Table had zero real rows')
    const screenshotDir = path.resolve(
      process.cwd(),
      'artifacts/e2e-14/screens',
    )
    mkdirSync(screenshotDir, { recursive: true })
    const processShot = path.join(
      screenshotDir,
      `e2e-14-processes-${Date.now()}.png`,
    )
    await browser.execute(() => {
      document
        .querySelector('[data-testid="genui-diagnostics-card"]')
        ?.scrollIntoView({ block: 'center' })
    })
    await browser.pause(300)
    await browser.saveScreenshot(processShot)
    notes.push(`process screenshot: ${processShot}`)

    const logsButton = await clickDiagnostics('logs')
    notes.push(`logs click: ${JSON.stringify(logsButton)}`)
    check(logsButton.clicked, 'the log diagnostics button was disabled')
    const logs = await waitDiagnostics('logs')
    notes.push(`logs: ${JSON.stringify(logs)}`)
    check(logs !== null, 'the log diagnostics never rendered')
    check(logs.logs, 'the log diagnostics had no LogViewer')
    if (process.platform === 'darwin') {
      check(logs.logEntries >= 1, 'the macOS log viewer had zero entries')
    } else if (logs.logEntries === 0) {
      notes.push(
        'logs empty: the platform returned no readable entries; the host note is authoritative',
      )
    }
    const logShot = path.join(screenshotDir, `e2e-14-logs-${Date.now()}.png`)
    await browser.execute(() => {
      document
        .querySelector('[data-testid="genui-diagnostics-log-hint"]')
        ?.scrollIntoView({ block: 'start' })
    })
    await browser.pause(300)
    await browser.saveScreenshot(logShot)
    notes.push(`log screenshot: ${logShot}`)

    const closed = await browser.execute(() => {
      const dockRoot = document.querySelector('[data-testid="ai-dock"]')
      const close = Array.from(dockRoot?.querySelectorAll('button') ?? []).find(
        button => /close/i.test(button.textContent ?? ''),
      )
      if (!(close instanceof HTMLElement)) return false
      close.click()
      return true
    })
    await browser.pause(500)
    const after = await browser.execute(() => ({
      diagnostics:
        document.querySelector('[data-testid="genui-diagnostics-card"]') !==
        null,
      remoteTabs: Array.from(document.querySelectorAll('[role="tab"]')).filter(
        tab => tab.getAttribute('data-tab-type') === 'remote',
      ).length,
      canvas: document.querySelector('.xterm canvas') !== null,
    }))
    notes.push(`after close: ${JSON.stringify(after)}`)
    check(closed, 'the AI dock had no close button')
    check(!after.diagnostics, 'the diagnostics surface survived the dock close')
    check(after.remoteTabs >= 1, 'closing the dock closed the SSH tab')
    check(after.canvas, 'closing the dock removed the terminal canvas')
  })
})
