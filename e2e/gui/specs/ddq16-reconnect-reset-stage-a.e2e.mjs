// DDQ16 / RESET_TO_DEFAULT — Stage A: reset and save, then end the app normally.
//
// Stage B is a new process against this exact profile. It cannot see React state or the
// WebDriver session this stage used; it reads the fields from the running product and
// the keys from SQLite. The contract below is what binds the two processes to the same
// run, binary and source.

import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { browser, expect } from '@wdio/globals'
import { computeSourceFingerprint } from '../../../scripts/check-verification-evidence.mjs'
import { binaryInfo, writeEvidence } from '../fixtures/evidence.mjs'
import {
  clickReset,
  clickSave,
  ensureDefault,
  openConnectionSettings,
  readReconnectUi,
  readStoredReconnectSettings,
  reconnectSourceDefaults,
  setReconnectField,
  waitForStored,
} from '../fixtures/reconnect-settings.mjs'

const CASE = 'ddq16-reconnect-reset-stage-a'
export const EXPECTED_CASES = 1

const SCENARIO_ID = 'ddq16-reconnect-reset-restart'
const CONTRACT_PATH = path.resolve(
  import.meta.dirname,
  `../artifacts/${SCENARIO_ID}/stage-a-contract.json`,
)
const DEFAULTS = reconnectSourceDefaults()

describe('DDQ16 / RESET_TO_DEFAULT — Stage A', () => {
  const failures = []

  afterEach(function () {
    if (this.currentTest?.state !== 'failed') return
    const fromRunner = process.__guiE2ELastError
    const runnerText =
      fromRunner && fromRunner.title === this.currentTest.title
        ? fromRunner.text
        : null
    const error = this.currentTest.err
    failures.push({
      title: this.currentTest.title,
      error:
        runnerText ??
        (typeof error === 'string' ? error : undefined) ??
        error?.message ??
        String(error ?? '(no error text)'),
    })
  })

  after(async () => {
    await writeEvidence(CASE, {
      ...(failures.length === 0
        ? {}
        : { error: failures.map(f => `${f.title}: ${f.error}`).join('\n') }),
      verdict: failures.length === 0 ? 'PASS' : 'FAIL',
      extra: { failures, defaults: DEFAULTS, contractPath: CONTRACT_PATH },
    })
  })

  it('saves a non-default pair, resets it and saves the removal', async () => {
    await openConnectionSettings(browser)
    await ensureDefault(browser)

    await setReconnectField(browser, 'reconnectMaxAttempts', '3')
    await setReconnectField(browser, 'reconnectBaseDelayMs', '250')
    await clickSave(browser)
    await waitForStored(
      browser,
      state => state.hasAttempts && state.attempts === 3 && state.delay === 250,
      'Stage A could not store the non-default reconnect pair',
    )

    expect((await readReconnectUi(browser)).resetEnabled).toBe(true)
    await clickReset(browser)
    const beforeSave = await readStoredReconnectSettings()
    expect(beforeSave.hasAttempts).toBe(true)
    expect(beforeSave.hasDelay).toBe(true)

    await clickSave(browser)
    const afterSave = await waitForStored(
      browser,
      state => state.found && !state.hasAttempts && !state.hasDelay,
      'Stage A reset did not remove both reconnect keys after Save',
    )
    expect(afterSave.attemptsType).toBeNull()
    expect(afterSave.delayType).toBeNull()

    const home = process.env.GUI_E2E_HOME
    if (!home) throw new Error('GUI_E2E_HOME is unset')
    const runId = process.env.GUI_E2E_RUN_ID
    if (!runId) throw new Error('GUI_E2E_RUN_ID is unset')
    const binary = binaryInfo()
    const sourceFingerprint =
      process.env.GUI_E2E_SOURCE_FINGERPRINT ??
      (await computeSourceFingerprint())
    mkdirSync(path.dirname(CONTRACT_PATH), { recursive: true })
    writeFileSync(
      CONTRACT_PATH,
      JSON.stringify(
        {
          schemaVersion: 1,
          scenarioId: SCENARIO_ID,
          runId,
          profileId: path.basename(home),
          binarySha256: binary.sha256,
          sourceFingerprint,
          defaults: DEFAULTS,
          resetSavedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
    )
  })
})
