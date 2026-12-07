/**
 * Shared GUI/SQLite helpers for the DDQ16 reconnect-default acceptance.
 *
 * The acceptance is about one storage rule: an absent key means "use the shipped
 * default". A read that goes through `value ?? null` cannot see the difference between
 * an absent key, an explicit JSON null, an empty string and a stored zero, so these
 * helpers read the raw JSON and ask both SQLite's `json_type` and `Object.hasOwn`.
 */

import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const DEFAULTS_SOURCE = path.resolve(
  import.meta.dirname,
  '../../../packages/frontend/src/view/settings/reconnect-settings-patch.ts',
)

/** The shipped defaults, read from the source of truth rather than copied here. */
export function reconnectSourceDefaults() {
  const source = readFileSync(DEFAULTS_SOURCE, 'utf8')
  const read = name => {
    const match = new RegExp(`export const ${name} = (\\d+)`).exec(source)
    if (match === null)
      throw new Error(`${name} was not found in ${DEFAULTS_SOURCE}`)
    return Number(match[1])
  }
  return {
    maxAttempts: read('DEFAULT_RECONNECT_MAX_ATTEMPTS'),
    baseDelayMs: read('DEFAULT_RECONNECT_BASE_DELAY_MS'),
  }
}

/** Where the app keeps its database inside the throwaway profile. */
export function databasePath() {
  const configDir = process.env.TERMINAL_GUI_E2E_CONFIG_DIR
  if (configDir) return path.join(configDir, 'terminal.db')
  const home = process.env.GUI_E2E_HOME
  if (!home)
    throw new Error(
      'GUI_E2E_HOME is not set; run through scripts/run-gui-e2e.mjs',
    )
  if (process.platform === 'darwin') {
    return path.join(
      home,
      'Library',
      'Application Support',
      'com.baicie.termius',
      'terminal.db',
    )
  }
  if (process.platform === 'win32') {
    return path.join(
      home,
      'AppData',
      'Roaming',
      'com.baicie.termius',
      'terminal.db',
    )
  }
  return path.join(home, '.config', 'com.baicie.termius', 'terminal.db')
}

/**
 * The reconnect keys as stored, with presence kept separate from value.
 *
 * `json_type` answers the SQLite side (`null` for a missing path, `"null"` for an
 * explicit JSON null, `"text"` for an empty string, `"integer"` for zero). `has*`
 * answers the JavaScript side. The two are recorded together so a future reader can
 * see which layer classified the value.
 */
export async function readStoredReconnectSettings() {
  const file = databasePath()
  if (!existsSync(file)) throw new Error(`no database at ${file}`)
  const { DatabaseSync } = await import('node:sqlite')
  const database = new DatabaseSync(file, { readOnly: true })
  try {
    const row = database
      .prepare(
        'SELECT value, ' +
          "json_type(value, '$.reconnectMaxAttempts') AS attemptsType, " +
          "json_type(value, '$.reconnectBaseDelayMs') AS delayType " +
          "FROM settings WHERE key = 'app_settings'",
      )
      .get()
    if (!row) {
      return {
        found: false,
        raw: null,
        attemptsType: null,
        delayType: null,
        hasAttempts: false,
        hasDelay: false,
      }
    }
    const parsed = JSON.parse(row.value)
    const hasAttempts = Object.hasOwn(parsed, 'reconnectMaxAttempts')
    const hasDelay = Object.hasOwn(parsed, 'reconnectBaseDelayMs')
    return {
      found: true,
      raw: parsed,
      attemptsType: row.attemptsType ?? null,
      delayType: row.delayType ?? null,
      hasAttempts,
      hasDelay,
      attempts: hasAttempts ? parsed.reconnectMaxAttempts : undefined,
      delay: hasDelay ? parsed.reconnectBaseDelayMs : undefined,
    }
  } finally {
    database.close()
  }
}

/** Navigate the SPA without a full document load. */
export async function goTo(browser, target) {
  await browser.execute(pathname => {
    window.history.pushState({}, '', pathname)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, target)
}

/** Open Settings → Connection and wait for the reconnect controls. */
export async function openConnectionSettings(browser) {
  await goTo(browser, '/settings')
  /*
   * Activate the tab and prove the panel mounted in the **same** wait.
   *
   * Measured locally: the tab reached `data-state="active"`, the helper returned, and the
   * reconnect inputs were still absent a moment later because the settings view re-rendered
   * after its async row read. Waiting for the tab and then waiting for the inputs left a
   * window in which the first wait could succeed on a node that was about to be replaced.
   * Re-clicking on each poll is harmless when the tab is already active and closes that
   * window.
   */
  await browser.waitUntil(
    async () =>
      browser.execute(() => {
        if (document.querySelector('[data-testid="reconnectMaxAttempts"]')) {
          return true
        }
        const tabs = Array.from(document.querySelectorAll('[role="tab"]'))
        const tab = tabs.find(node =>
          /Connection|连接|Connexion/i.test(node.textContent ?? ''),
        )
        if (!(tab instanceof HTMLElement)) return false
        tab.dispatchEvent(
          new MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
            button: 0,
          }),
        )
        tab.dispatchEvent(
          new MouseEvent('mouseup', {
            bubbles: true,
            cancelable: true,
            button: 0,
          }),
        )
        tab.click()
        return (
          tab.getAttribute('data-state') === 'active' &&
          Boolean(
            document.querySelector('[data-testid="reconnectMaxAttempts"]'),
          )
        )
      }),
    {
      timeout: 30_000,
      interval: 300,
      timeoutMsg:
        'the Connection settings tab never became active with the reconnect controls ' +
        'mounted; the settings page may still be in its loading state',
    },
  )
}

/** Leave Settings and come back, so the next read comes from a fresh page load. */
export async function reopenSettings(browser) {
  await goTo(browser, '/hosts')
  await browser.waitUntil(
    async () => browser.execute(() => window.location.pathname === '/hosts'),
    { timeout: 10_000, interval: 200 },
  )
  await openConnectionSettings(browser)
}

/** Type into a field the way React sees a real user's input. */
export async function setReconnectField(browser, testid, value) {
  /*
   * ## Why this waits for the control instead of asserting once
   *
   * Measured on WebKitGTK: the Connection tab became active and the inputs existed,
   * then the settings view finished its async row read and replaced them. The next
   * `execute` found no input and reported "reconnectMaxAttempts is not an input",
   * which reads like a product defect and is a harness race — the same window
   * `openConnectionSettings` documents above.
   *
   * Writing the value is also not a fire-and-forget: React may render from the
   * persisted row after the event, so the assertion is the field's value, not the
   * dispatch.
   */
  /*
   * Write inside the poll, not after it. A missing node returns false so the next
   * attempt writes into the replacement; throwing here would turn a re-render into a
   * product-looking failure, which is what the first version measured.
   */
  await browser.waitUntil(
    async () =>
      browser.execute(
        (id, next) => {
          const input = document.querySelector(`[data-testid="${id}"]`)
          if (!(input instanceof HTMLInputElement)) return false
          const setter = Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            'value',
          )?.set
          setter?.call(input, next)
          input.dispatchEvent(new Event('input', { bubbles: true }))
          return true
        },
        testid,
        value,
      ),
    {
      timeout: 15_000,
      interval: 100,
      timeoutMsg: `${testid} never mounted to accept ${value}`,
    },
  )
  await browser.waitUntil(
    async () =>
      browser.execute(
        (id, next) => {
          const input = document.querySelector(`[data-testid="${id}"]`)
          return input instanceof HTMLInputElement && input.value === next
        },
        testid,
        value,
      ),
    {
      timeout: 10_000,
      interval: 100,
      timeoutMsg: `${testid} never accepted ${value}`,
    },
  )
}

/** The rendered values, placeholders and the reset button's state. */
export async function readReconnectUi(browser) {
  /*
   * The read *is* the readiness check.
   *
   * Waiting for the inputs and then reading them is two round trips, and the settings
   * page can replace the form between them after its async row load. Measured on
   * WebKitGTK: the wait passed, the next execute saw no input, and the assertion read
   * `undefined` — which looks like "the value is wrong" rather than "the node moved".
   * Returning null from inside the execute makes one call both the poll and the
   * observation, so there is no window to lose.
   */
  let ui = null
  await browser.waitUntil(
    async () => {
      ui = await browser.execute(() => {
        const read = id => {
          const input = document.querySelector(`[data-testid="${id}"]`)
          if (!(input instanceof HTMLInputElement)) return null
          return { value: input.value, placeholder: input.placeholder }
        }
        const reset = document.querySelector(
          '[data-testid="reconnect-reset-default"]',
        )
        const attempts = read('reconnectMaxAttempts')
        const delay = read('reconnectBaseDelayMs')
        if (attempts === null || delay === null) return null
        return {
          attempts,
          delay,
          resetEnabled:
            reset instanceof HTMLButtonElement ? !reset.disabled : null,
        }
      })
      return ui !== null
    },
    {
      timeout: 15_000,
      interval: 100,
      timeoutMsg:
        'the reconnect controls never stayed mounted long enough to read',
    },
  )
  return ui
}

/**
 * Wait until both reconnect inputs are mounted.
 *
 * Exported because the settings page can replace the form after its async row
 * read; every helper that reads or writes those fields calls it first.
 */
export async function waitForReconnectControls(browser, timeout = 15_000) {
  await browser.waitUntil(
    async () =>
      browser.execute(() => {
        const attempts = document.querySelector(
          '[data-testid="reconnectMaxAttempts"]',
        )
        const delay = document.querySelector(
          '[data-testid="reconnectBaseDelayMs"]',
        )
        return (
          attempts instanceof HTMLInputElement &&
          delay instanceof HTMLInputElement
        )
      }),
    {
      timeout,
      interval: 100,
      timeoutMsg: 'the reconnect controls left the settings page',
    },
  )
}

/**
 * Click the product's Save button through a real WebDriver pointer.
 *
 * The button has no test id, and adding one would change the production fingerprint for
 * a test-only need. Tagging it at runtime gives WebDriver the same element to click.
 */
export async function clickSave(browser) {
  // Mark inside the poll: the same re-render that replaces the inputs also
  // replaces the button, and a mark on a detached node is not clickable.
  const marked = await browser
    .waitUntil(
      async () =>
        browser.execute(() => {
          const button = Array.from(document.querySelectorAll('button')).find(
            candidate =>
              !candidate.disabled &&
              /^(save|保存|enregistrer)$/i.test(
                (candidate.textContent ?? '').trim(),
              ),
          )
          if (!(button instanceof HTMLElement)) return false
          button.setAttribute('data-e2e-settings-save', '1')
          return true
        }),
      {
        timeout: 15_000,
        interval: 100,
        timeoutMsg: 'no enabled Save button was found',
      },
    )
    .catch(() => false)
  if (!marked) throw new Error('no enabled Save button was found')
  const save = await browser.$('[data-e2e-settings-save="1"]')
  await save.click()
  /*
   * The click is the start of the write, not the write.
   *
   * Measured on the macOS runner: the pointer click was delivered, Settings stayed open
   * and the next read still saw the old row. The DOM then went away under a later wait,
   * so "the Save click happened" and "the row was written" were two different facts.
   * Returning only after the Save button is no longer busy keeps callers from observing
   * the page mid-write; the actual row is still asserted by `waitForStored`.
   */
  await browser
    .waitUntil(
      async () =>
        browser.execute(() => {
          const button = document.querySelector('[data-e2e-settings-save="1"]')
          if (!(button instanceof HTMLButtonElement)) return true
          return (
            button.getAttribute('data-saving') !== 'true' &&
            !/saving|保存中|enregistrement/i.test(button.textContent ?? '')
          )
        }),
      {
        timeout: 15_000,
        interval: 200,
        timeoutMsg: 'Settings never finished saving',
      },
    )
    .catch(() => undefined)
}

/** Click the explicit Reset control through a real WebDriver pointer. */
export async function clickReset(browser) {
  // Click inside the poll for the same reason the save button is marked there.
  await browser.waitUntil(
    async () =>
      browser.execute(() => {
        const reset = document.querySelector(
          '[data-testid="reconnect-reset-default"]',
        )
        if (reset instanceof HTMLButtonElement) {
          reset.click()
          return true
        }
        return false
      }),
    {
      timeout: 15_000,
      interval: 100,
      timeoutMsg: 'the Reset control never appeared',
    },
  )
}

/** Wait for a stored-state predicate, returning the last observation. */
export async function waitForStored(
  browser,
  predicate,
  timeoutMsg,
  timeout = 15_000,
) {
  let last = null
  await browser.waitUntil(
    async () => {
      last = await readStoredReconnectSettings()
      return predicate(last)
    },
    { timeout, interval: 250, timeoutMsg },
  )
  return last
}

/** Put the profile back into the shipped-default state through the product's controls. */
export async function ensureDefault(browser) {
  const ui = await readReconnectUi(browser)
  if (ui.resetEnabled === true) {
    await clickReset(browser)
    await clickSave(browser)
  }
  await waitForStored(
    browser,
    /*
     * A fresh profile has no `app_settings` row at all. That is the strongest form of
     * "absent means the shipped default"; requiring a row would turn the first case on
     * a clean profile into an impossible precondition.
     */
    stored => !stored.found || (!stored.hasAttempts && !stored.hasDelay),
    'the profile did not reach the shipped default before the case started',
  )
}
