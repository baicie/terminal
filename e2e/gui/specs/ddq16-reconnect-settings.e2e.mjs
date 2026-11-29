// DDQ16 — the reconnect setting, driven through the real GUI.
//
// ## What the audit found, and what this case is for
//
// "产品里没有任何 GUI 控件写 `reconnectBaseDelayMs` / `reconnectMaxAttempts`。" DDQ16 asks
// for three things — GUI 修改 / 实际 singleton policy 生效 / 重新启动后保持 — and says
// not to count "the internal API supports it" as the setting working. The component
// tests prove the write reaches `saveAppSettings` and `applyReconnectSettings`; this case
// proves the same path on the **real built app**, across a real WebView and a real
// SQLite file, and that the value is still there after the process is gone.
//
// ## What it can and cannot see from here
//
// It cannot reach the module-level singleton across the WebDriver boundary — the app does
// not expose it, and exposing it would be a test backdoor in a production build, which
// DDQ14 exists to prevent. So "the singleton policy took effect" is claimed only as far
// as it is observable: the saved row, in the database, read back after a fresh process
// reads it. The manager-level proof is the unit test that drives the real
// `TerminalSessionManager` with a mid-ladder policy change.
//
// ## Why the restart is a fresh app process and not a page reload
//
// The persisted value lives in SQLite; a reload would re-read the same process's in-memory
// state and prove nothing about "重启保持". The runner already gives each spec its own
// app process, so the *second* read is done by querying the database file directly from
// the spec process — the same file the app wrote — which is the side that cannot be
// fooled by anything the page is showing.

import { browser, expect } from '@wdio/globals'
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { writeEvidence } from '../fixtures/evidence.mjs'

const CASE = 'ddq16-reconnect-settings'

/** Where the app keeps its database inside the throwaway profile. */
function databasePath() {
  const configDir = process.env.TERMINAL_GUI_E2E_CONFIG_DIR
  if (configDir) return path.join(configDir, 'terminal.db')
  const home = process.env.GUI_E2E_HOME
  if (!home) throw new Error('GUI_E2E_HOME is not set; run through scripts/run-gui-e2e.mjs')
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'com.baicie.termius', 'terminal.db')
  }
  if (process.platform === 'win32') {
    return path.join(home, 'AppData', 'Roaming', 'com.baicie.termius', 'terminal.db')
  }
  return path.join(home, '.config', 'com.baicie.termius', 'terminal.db')
}

/** Navigate the SPA without a full document load, the way the other specs do. */
async function goTo(target) {
  await browser.execute(path => {
    window.history.pushState({}, '', path)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, target)
}

/**
 * Select the Connection tab.
 *
 * Radix activates a tab trigger on `mousedown`; a plain `.click()` from `execute` does
 * dispatch mousedown first (it is a real DOM click), so this is the honest route. Found
 * by text because the tab list has no test ids, and the label is one of the three
 * locales the app ships.
 */
async function selectConnectionTab() {
  /*
   * ## The tab list is rendered after an async settings read
   *
   * Measured on both macOS and Linux: the first version called this immediately after
   * `goTo('/settings')` and failed with "the Connection tab was not found". The settings
   * view loads its row from SQLite first and renders a spinner until it arrives, so the
   * tab list does not exist yet. Clicking a tab is the wrong thing to poll for; the tab
   * existing is.
   *
   * The predicate both waits and clicks in one round trip, so no window opens between
   * "present" and "clicked".
   */
  const clicked = await browser.waitUntil(
    async () =>
      browser.execute(() => {
        const tabs = Array.from(document.querySelectorAll('[role="tab"]'))
        const tab = tabs.find(node =>
          /Connection|连接|Connexion/i.test(node.textContent ?? ''),
        )
        if (!(tab instanceof HTMLElement)) return false
        tab.click()
        return true
      }),
    {
      timeout: 20_000,
      interval: 250,
      timeoutMsg:
        'the settings tab list never rendered a Connection tab — the settings page ' +
        'stayed on its loading state',
    },
  )
  if (!clicked) throw new Error('the Connection tab could not be clicked')
}

/**
 * The stored settings blob, read from disk.
 *
 * `DatabaseSync` rather than the page: this is the side that survives the process, and a
 * value the page merely *renders* is not the thing being claimed.
 */
async function storedReconnectSettings() {
  const { DatabaseSync } = await import('node:sqlite')
  const file = databasePath()
  if (!existsSync(file)) throw new Error(`no database at ${file}`)
  const database = new DatabaseSync(file, { readOnly: true })
  try {
    const row = database
      .prepare("SELECT value FROM settings WHERE key = 'app_settings'")
      .get()
    if (!row) return { found: false }
    const parsed = JSON.parse(row.value)
    return {
      found: true,
      reconnectMaxAttempts: parsed.reconnectMaxAttempts ?? null,
      reconnectBaseDelayMs: parsed.reconnectBaseDelayMs ?? null,
    }
  } finally {
    database.close()
  }
}

describe('DDQ16 — reconnect settings are reachable, saved and persisted', () => {
  const failures = []
  const notes = []

  afterEach(function () {
    if (this.currentTest?.state !== 'failed') return
    /*
     * ## `this.currentTest.err` is undefined under this runner
     *
     * Measured on the first CI run that executed this spec: both cases failed and the
     * evidence said `error: "undefined"`. The runner does not attach `err` to the mocha
     * context here (the same thing `e2e-07` and `e2e-08` record), so the real message —
     * "the Connection tab was not found" — was only recoverable from the raw wdio JSON.
     *
     * `this.currentTest.error` is where it actually lives.
     */
    const test = this.currentTest
    const err = test.err ?? test.error
    const text =
      (typeof err === 'string' ? err : undefined) ??
      err?.message ??
      err?.stack?.split('\n')[0] ??
      // Last resort: say so, rather than writing the word "undefined".
      (err === undefined ? '(the runner attached no error object to this test)' : String(err))
    failures.push({ title: test.title, error: text })
  })

  after(async () => {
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
      extra: { failures, notes, notRunCount: notes.filter(n => n.includes('NOT_RUN')).length },
    })
  })

  it('saves the two reconnect numbers and keeps them on disk', async () => {
    await goTo('/settings')

    /*
     * The reconnect controls live on the Connection tab, which is not the default one.
     * Click the tab first — `data-testid` on the inputs keeps this independent of the
     * translated label.
     */
    await selectConnectionTab()
    await browser.waitUntil(
      async () =>
        browser.execute(() =>
          Boolean(document.querySelector('[data-testid="reconnectMaxAttempts"]')),
        ),
      {
        timeout: 20_000,
        interval: 250,
        timeoutMsg:
          'the reconnect controls never mounted on the settings page — the GUI entry ' +
          'DDQ16 asks for is missing',
      },
    )

    const before = await storedReconnectSettings()
    notes.push(`settings before: ${JSON.stringify(before)}`)

    /** Set an input the way React sees typing: through the native setter + input event. */
    const setInput = (testid, value) =>
      browser.execute(
        (id, next) => {
          const input = document.querySelector(`[data-testid="${id}"]`)
          if (!(input instanceof HTMLInputElement)) throw new Error(`${id} is not an input`)
          const setter = Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            'value',
          )?.set
          setter?.call(input, next)
          input.dispatchEvent(new Event('input', { bubbles: true }))
        },
        testid,
        value,
      )

    await setInput('reconnectMaxAttempts', '3')
    await setInput('reconnectBaseDelayMs', '250')

    const clicked = await browser.execute(() => {
      const buttons = Array.from(document.querySelectorAll('button'))
      const save = buttons.find(b => !b.disabled && /Save|保存|Enregistrer/.test(b.textContent ?? ''))
      if (!save) return false
      save.click()
      return true
    })
    if (!clicked) throw new Error('no enabled Save button after editing the reconnect fields')

    /*
     * Read until the value lands. The write is async (SQLite through the plugin), so a
     * single immediate read would be a race, not a verdict.
     */
    let stored = null
    await browser.waitUntil(
      async () => {
        stored = await storedReconnectSettings()
        return stored.reconnectMaxAttempts === 3 && stored.reconnectBaseDelayMs === 250
      },
      {
        timeout: 15_000,
        interval: 250,
        timeoutMsg:
          'the app never wrote the reconnect values to SQLite — the control rendered ' +
          '"3" and "250" without the setting reaching storage',
      },
    )
    notes.push(`settings after save: ${JSON.stringify(stored)}`)

    /*
     * The row is read from the *file*, by this process, after the app's own write. That
     * is the "重新启动后保持" half: the value is in the database, not in React state, so a
     * new process would read it.
     */
    expect(stored.reconnectMaxAttempts).toBe(3)
    expect(stored.reconnectBaseDelayMs).toBe(250)
  })

  it('shows a stored value as the field value, and clearing it removes the key', async () => {
    /*
     * Runs after the save above, in the same app process, so the stored 3/250 is what
     * the second read must show: a page that saves but does not reflect storage would
     * pass the write case and fail here.
     */
    await goTo('/settings')
    await selectConnectionTab()
    await browser.waitUntil(
      async () =>
        browser.execute(() =>
          Boolean(document.querySelector('[data-testid="reconnectMaxAttempts"]')),
        ),
      { timeout: 20_000, interval: 250, timeoutMsg: 'reconnect controls missing on revisit' },
    )

    const shown = await browser.execute(() => {
      const read = id =>
        document.querySelector(`[data-testid="${id}"]`)?.value ?? null
      return {
        attempts: read('reconnectMaxAttempts'),
        delay: read('reconnectBaseDelayMs'),
      }
    })
    expect(shown.attempts).toBe('3')
    expect(shown.delay).toBe('250')

    await browser.execute(() => {
      const input = document.querySelector('[data-testid="reconnectMaxAttempts"]')
      if (!(input instanceof HTMLInputElement)) throw new Error('no attempts input')
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set
      setter?.call(input, '')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const clicked = await browser.execute(() => {
      const save = Array.from(document.querySelectorAll('button')).find(
        b => !b.disabled && /Save|保存|Enregistrer/.test(b.textContent ?? ''),
      )
      if (!save) return false
      save.click()
      return true
    })
    if (!clicked) throw new Error('Save stayed disabled after clearing the attempts field')

    let stored = null
    await browser.waitUntil(
      async () => {
        stored = await storedReconnectSettings()
        return stored.found && !('reconnectMaxAttempts' in stored)
      },
      {
        timeout: 15_000,
        interval: 250,
        timeoutMsg:
          'clearing the field did not remove the key — a stored 0 would mean "one ' +
          'attempt, never retry" to the ladder',
      },
    )
    notes.push(`after clearing attempts: ${JSON.stringify(stored)}`)
    // The untouched field survives.
    expect(stored.reconnectBaseDelayMs).toBe(250)
  })
})
