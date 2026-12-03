// DDQ16 / RESET_TO_DEFAULT — the explicit reset, driven through the real GUI.
//
// The existing DDQ16 spec proves the two inputs save and survive a revisit. This spec
// is the acceptance the readiness matrix marked NOT_RUN: clicking the product's
// `reconnect-reset-default` control in a real WebView, saving, and proving the two
// keys are **absent** from the persisted JSON rather than written as 5 / 500.
//
// It also proves the two negative properties that make "absent means default" real:
//   * Reset is a draft until Save; clicking it does not write the database.
//   * Leaving without Save restores the previously persisted non-default values.

import { browser, expect } from '@wdio/globals'
import { writeEvidence } from '../fixtures/evidence.mjs'
import {
  clickReset,
  clickSave,
  ensureDefault,
  openConnectionSettings,
  readReconnectUi,
  readStoredReconnectSettings,
  reconnectSourceDefaults,
  reopenSettings,
  setReconnectField,
  waitForStored,
} from '../fixtures/reconnect-settings.mjs'

const CASE = 'ddq16-reconnect-reset'
export const EXPECTED_CASES = 3

const DEFAULTS = reconnectSourceDefaults()

async function saveValues(attempts, delay) {
  await setReconnectField(browser, 'reconnectMaxAttempts', attempts)
  await setReconnectField(browser, 'reconnectBaseDelayMs', delay)
  await clickSave(browser)
}

describe('DDQ16 / RESET_TO_DEFAULT — explicit reset in the real WebView', () => {
  const failures = []
  const observations = []
  let lastStep = null
  const step = name => {
    lastStep = name
    observations.push(`step: ${name}`)
  }

  afterEach(function () {
    if (this.currentTest?.state !== 'failed') return
    failures.push({
      title: this.currentTest.title,
      error: lastStep ?? '(no step note was recorded before the failure)',
    })
  })

  after(async () => {
    await writeEvidence(CASE, {
      ...(failures.length === 0
        ? {}
        : { error: failures.map(f => `${f.title}: ${f.error}`).join('\n') }),
      verdict: failures.length === 0 ? 'PASS' : 'FAIL',
      extra: {
        failures,
        observations,
        defaults: DEFAULTS,
        clearFieldToDefault: 'NOT_RUN',
        clearFieldToDefaultReason:
          'this spec covers the explicit Reset control; the separate clear-the-field ' +
          'gesture is recorded by ddq16-reconnect-settings',
      },
    })
  })

  it('removes both non-default keys and shows the shipped defaults', async () => {
    step('open Connection settings')
    await openConnectionSettings(browser)
    step('start from the shipped default')
    await ensureDefault(browser)

    step('save two non-default values')
    await saveValues('3', '250')
    const stored = await waitForStored(
      browser,
      state =>
        state.hasAttempts &&
        state.attempts === 3 &&
        state.hasDelay &&
        state.delay === 250,
      'the two non-default reconnect values never reached SQLite',
    )
    expect(stored.attemptsType).toBe('integer')
    expect(stored.delayType).toBe('integer')

    step('confirm the Reset control is enabled')
    let ui = await readReconnectUi(browser)
    expect(ui.attempts?.value).toBe('3')
    expect(ui.delay?.value).toBe('250')
    expect(ui.resetEnabled).toBe(true)

    step('click the explicit Reset control')
    await clickReset(browser)
    ui = await readReconnectUi(browser)
    expect(ui.attempts?.value).toBe('')
    expect(ui.delay?.value).toBe('')
    expect(ui.attempts?.placeholder).toBe(String(DEFAULTS.maxAttempts))
    expect(ui.delay?.placeholder).toBe(String(DEFAULTS.baseDelayMs))
    expect(ui.resetEnabled).toBe(false)

    step('Reset must not persist before Save')
    const beforeSave = await readStoredReconnectSettings()
    expect(beforeSave.hasAttempts).toBe(true)
    expect(beforeSave.hasDelay).toBe(true)
    expect(beforeSave.attempts).toBe(3)
    expect(beforeSave.delay).toBe(250)

    step('Save the reset')
    await clickSave(browser)
    const afterSave = await waitForStored(
      browser,
      state => state.found && !state.hasAttempts && !state.hasDelay,
      'the persisted reconnect keys were not removed after saving the reset',
    )
    expect(afterSave.attemptsType).toBeNull()
    expect(afterSave.delayType).toBeNull()
    expect(afterSave.attempts).toBeUndefined()
    expect(afterSave.delay).toBeUndefined()
    expect(afterSave.raw.reconnectMaxAttempts).toBeUndefined()
    expect(afterSave.raw.reconnectBaseDelayMs).toBeUndefined()

    step('reopen Settings and read the default state from SQLite')
    await reopenSettings(browser)
    ui = await readReconnectUi(browser)
    expect(ui.attempts?.value).toBe('')
    expect(ui.delay?.value).toBe('')
    expect(ui.attempts?.placeholder).toBe(String(DEFAULTS.maxAttempts))
    expect(ui.delay?.placeholder).toBe(String(DEFAULTS.baseDelayMs))
    expect(ui.resetEnabled).toBe(false)
  })

  it('removes a single non-default key for either field', async () => {
    step('open Connection settings')
    await openConnectionSettings(browser)

    for (const variant of [
      {
        field: 'reconnectMaxAttempts',
        value: '3',
        present: 'hasAttempts',
        other: 'hasDelay',
      },
      {
        field: 'reconnectBaseDelayMs',
        value: '250',
        present: 'hasDelay',
        other: 'hasAttempts',
      },
    ]) {
      step(`start from the shipped default before ${variant.field}`)
      await ensureDefault(browser)

      step(`save only ${variant.field}`)
      await setReconnectField(browser, variant.field, variant.value)
      await clickSave(browser)
      const stored = await waitForStored(
        browser,
        state => state[variant.present] === true && state[variant.other] === false,
        `${variant.field} was not stored as the only non-default reconnect key`,
      )
      expect(stored.raw[variant.field]).toBe(Number(variant.value))

      step(`reset the single ${variant.field} value`)
      expect((await readReconnectUi(browser)).resetEnabled).toBe(true)
      await clickReset(browser)
      await clickSave(browser)
      await waitForStored(
        browser,
        state => !state.hasAttempts && !state.hasDelay,
        `resetting ${variant.field} did not remove both reconnect keys`,
      )
    }
  })

  it('does not persist a reset until Save, and a reopen restores the old values', async () => {
    step('open Connection settings')
    await openConnectionSettings(browser)
    step('start from the shipped default')
    await ensureDefault(browser)

    step('save a known non-default pair')
    await saveValues('4', '300')
    await waitForStored(
      browser,
      state => state.attempts === 4 && state.delay === 300,
      'the known non-default pair never reached SQLite',
    )

    step('click Reset without Save')
    await clickReset(browser)
    let ui = await readReconnectUi(browser)
    expect(ui.attempts?.value).toBe('')
    expect(ui.delay?.value).toBe('')

    step('the database still holds the old values')
    const stillStored = await readStoredReconnectSettings()
    expect(stillStored.hasAttempts).toBe(true)
    expect(stillStored.hasDelay).toBe(true)
    expect(stillStored.attempts).toBe(4)
    expect(stillStored.delay).toBe(300)

    step('leave Settings without saving and reopen it')
    await reopenSettings(browser)
    ui = await readReconnectUi(browser)
    expect(ui.attempts?.value).toBe('4')
    expect(ui.delay?.value).toBe('300')
    expect(ui.resetEnabled).toBe(true)
    const afterReopen = await readStoredReconnectSettings()
    expect(afterReopen.attempts).toBe(4)
    expect(afterReopen.delay).toBe(300)
  })
})
