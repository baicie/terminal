// DDQ16 / RESET_TO_DEFAULT — Stage B: a new process must read the default state.
//
// This is not a page reload. The runner starts a new app process with a new WebDriver
// session against the same throwaway profile Stage A used. The GUI fields and the raw
// SQLite JSON are both read here.

import { readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { browser, expect } from '@wdio/globals'
import { computeSourceFingerprint } from '../../../scripts/check-verification-evidence.mjs'
import { binaryInfo, writeEvidence } from '../fixtures/evidence.mjs'
import {
  openConnectionSettings,
  readReconnectUi,
  readStoredReconnectSettings,
  reconnectSourceDefaults,
} from '../fixtures/reconnect-settings.mjs'

const CASE = 'ddq16-reconnect-reset-stage-b'
export const EXPECTED_CASES = 1

const SCENARIO_ID = 'ddq16-reconnect-reset-restart'
const CONTRACT_PATH = path.resolve(
  import.meta.dirname,
  `../artifacts/${SCENARIO_ID}/stage-a-contract.json`,
)
const DEFAULTS = reconnectSourceDefaults()

async function readContract() {
  let contract
  try {
    contract = JSON.parse(readFileSync(CONTRACT_PATH, 'utf8'))
  } catch (error) {
    throw new Error(`Stage B has no Stage A contract: ${String(error)}`)
  }
  const home = process.env.GUI_E2E_HOME
  if (!home) throw new Error('GUI_E2E_HOME is unset')
  const binary = binaryInfo()
  const sourceFingerprint =
    process.env.GUI_E2E_SOURCE_FINGERPRINT ?? (await computeSourceFingerprint())
  const mismatches = []
  if (contract.schemaVersion !== 1) mismatches.push('schemaVersion')
  if (contract.scenarioId !== SCENARIO_ID) mismatches.push('scenarioId')
  if (contract.runId !== (process.env.GUI_E2E_RUN_ID ?? null)) mismatches.push('runId')
  if (contract.profileId !== path.basename(home)) mismatches.push('profileId')
  if (contract.binarySha256 !== binary.sha256) mismatches.push('binarySha256')
  if (contract.sourceFingerprint !== sourceFingerprint) mismatches.push('sourceFingerprint')
  if (mismatches.length > 0) {
    throw new Error(
      `Stage B received a different state than Stage A produced: ${mismatches.join(', ')}`,
    )
  }
  return contract
}

describe('DDQ16 / RESET_TO_DEFAULT — Stage B', () => {
  const failures = []
  let contract = null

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
      extra: { failures, defaults: DEFAULTS, contract },
    })
  })

  it('opens in a fresh process and reads defaults from the GUI and SQLite', async () => {
    contract = await readContract()
    await openConnectionSettings(browser)
    const ui = await readReconnectUi(browser)
    expect(ui.attempts?.value).toBe('')
    expect(ui.delay?.value).toBe('')
    expect(ui.attempts?.placeholder).toBe(String(DEFAULTS.maxAttempts))
    expect(ui.delay?.placeholder).toBe(String(DEFAULTS.baseDelayMs))
    expect(ui.resetEnabled).toBe(false)

    const stored = await readStoredReconnectSettings()
    expect(stored.found).toBe(true)
    expect(stored.hasAttempts).toBe(false)
    expect(stored.hasDelay).toBe(false)
    expect(stored.attemptsType).toBeNull()
    expect(stored.delayType).toBeNull()
  })
})
