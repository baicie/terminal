// RC TASK 04 / Stage B — the new process must show the restored GUI and use the restored host.
//
// Stage A performed the product's backup and restore and ended normally. This stage is a
// fresh app process with a fresh WebDriver session against the same isolated profile. It
// does not accept a database read as proof of the GUI or SSH: the host cards, snippet view,
// reconnect controls and terminal output are all read from the running product.

import { readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { browser } from '@wdio/globals'
import { computeSourceFingerprint } from '../../../scripts/check-verification-evidence.mjs'
import { binaryInfo, writeEvidence } from '../fixtures/evidence.mjs'
import {
  readRestoreScenarioData,
  RESTORE_EPHEMERAL_HOST_ID,
  RESTORE_EPHEMERAL_HOST_NAME,
  RESTORE_RECONNECT_ATTEMPTS,
  RESTORE_RECONNECT_BASE_MS,
  RESTORE_SNIPPET_ID,
  RESTORE_SNIPPET_NAME,
} from '../fixtures/restore-scenario.mjs'

const CASE = 'rc-task04-restore-stage-b'
export const EXPECTED_CASES = 1

const SCENARIO_ID = 'rc-task04-restore'
const STAGE_A_CONTRACT = path.resolve(
  import.meta.dirname,
  `../artifacts/${SCENARIO_ID}/stage-a-contract.json`,
)

function databasePath() {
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

async function goTo(target) {
  await browser.execute(pathname => {
    window.history.pushState({}, '', pathname)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, target)
}

async function assertStageAContract() {
  let contract
  try {
    contract = JSON.parse(readFileSync(STAGE_A_CONTRACT, 'utf8'))
  } catch (error) {
    throw new Error(`Stage B has no Stage A contract: ${String(error)}`)
  }
  const profileHome = process.env.GUI_E2E_HOME
  if (!profileHome) throw new Error('GUI_E2E_HOME is unset')
  const binary = binaryInfo()
  const sourceFingerprint =
    process.env.GUI_E2E_SOURCE_FINGERPRINT ?? (await computeSourceFingerprint())
  const mismatches = []
  if (contract.runId !== (process.env.GUI_E2E_RUN_ID ?? null))
    mismatches.push('runId')
  if (contract.scenarioId !== SCENARIO_ID) mismatches.push('scenarioId')
  if (contract.profileId !== path.basename(profileHome))
    mismatches.push('profileId')
  if (contract.binarySha256 !== binary.sha256) mismatches.push('binarySha256')
  if (contract.sourceFingerprint !== sourceFingerprint)
    mismatches.push('sourceFingerprint')
  if (typeof contract.backupId !== 'string' || contract.backupId === '')
    mismatches.push('backupId')
  if (mismatches.length > 0) {
    throw new Error(
      `Stage B received a different state than Stage A produced: ${mismatches.join(', ')}`,
    )
  }
  return contract
}

async function waitForText(text, timeout = 30_000) {
  await browser.waitUntil(
    async () =>
      browser.execute(
        wanted => (document.body.textContent ?? '').includes(wanted),
        text,
      ),
    { timeout, interval: 250, timeoutMsg: `the GUI never showed "${text}"` },
  )
}

async function openConnectionSettings() {
  await goTo('/settings')
  await browser.waitUntil(
    async () =>
      browser.execute(() => {
        const tab = Array.from(document.querySelectorAll('[role="tab"]')).find(
          node => /Connection|连接|Connexion/i.test(node.textContent ?? ''),
        )
        if (!(tab instanceof HTMLElement)) return false
        tab.dispatchEvent(
          new MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
            button: 0,
          }),
        )
        tab.click()
        return tab.getAttribute('data-state') === 'active'
      }),
    {
      timeout: 20_000,
      interval: 250,
      timeoutMsg: 'the Connection settings tab never opened',
    },
  )
  await browser.waitUntil(
    async () =>
      browser.execute(
        () =>
          document.querySelector('[data-testid="reconnectBaseDelayMs"]') !==
          null,
      ),
    {
      timeout: 20_000,
      interval: 250,
      timeoutMsg: 'the reconnect controls never mounted',
    },
  )
}

async function terminalBufferLines() {
  return browser.execute(() => {
    /*
     * The probe resolves the **visible** terminal itself. Reading the registry by index
     * gave empty lines for the visible SSH terminal even though the same probe's
     * `snapshot()` carried the prompt — the buffer object and the active terminal were
     * not the pairing the index assumed.
     */
    const text = globalThis.__terminalGuiE2E?.snapshot?.()?.text ?? ''
    return text
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean)
  })
}

async function connectRestoredHostAndRun(token) {
  await goTo('/hosts')
  await waitForText('E2E Local')
  const clicked = await browser.execute(() => {
    const card = Array.from(
      document.querySelectorAll('button.card-interactive'),
    ).find(button => (button.textContent ?? '').includes('E2E Local'))
    if (!(card instanceof HTMLElement)) return false
    card.click()
    return true
  })
  if (!clicked)
    throw new Error('the restored E2E Local card could not be clicked')
  // W2 makes the card open the read-only preview. The explicit Connect action
  // is the product's connection path; a bare card click no longer opens a tab.
  await browser.waitUntil(
    async () =>
      browser.execute(() => {
        const connect = document.querySelector(
          '[data-testid="host-details-connect"]',
        )
        return connect instanceof HTMLElement
      }),
    {
      timeout: 10_000,
      interval: 250,
      timeoutMsg: 'the restored host preview never exposed its Connect action',
    },
  )
  await browser.execute(() => {
    const connect = document.querySelector(
      '[data-testid="host-details-connect"]',
    )
    if (connect instanceof HTMLElement) connect.click()
  })
  await browser.waitUntil(
    async () =>
      browser.execute(
        () =>
          document.querySelector('[data-testid="tab-connection-connected"]') !==
          null,
      ),
    {
      timeout: 90_000,
      interval: 250,
      timeoutMsg: 'the restored host never connected',
    },
  )
  await browser.waitUntil(
    async () => {
      const lines = await terminalBufferLines()
      return lines.some(line => /[$%#>]\s*$/.test(line))
    },
    {
      timeout: 60_000,
      interval: 300,
      timeoutMsg: 'the restored shell never produced a prompt',
    },
  )
  await browser.execute(() => {
    const terminals = Array.from(document.querySelectorAll('.xterm'))
    const visible = terminals.find(
      node =>
        node.closest('.invisible') === null && node.closest('.hidden') === null,
    )
    const textarea = visible?.querySelector('.xterm-helper-textarea')
    if (textarea instanceof HTMLTextAreaElement) textarea.focus()
    return textarea instanceof HTMLTextAreaElement
  })
  const helpers = await browser.$$('.xterm-helper-textarea')
  let target = null
  for (const candidate of helpers) {
    const visible = await browser.execute(
      node =>
        node.closest('.invisible') === null && node.closest('.hidden') === null,
      candidate,
    )
    if (visible) {
      target = candidate
      break
    }
  }
  if (target === null) throw new Error('no visible terminal input exists')
  await target.click()
  await target.addValue(`echo ${token}`)
  await browser.keys('Enter')
  await browser.waitUntil(
    async () =>
      (await terminalBufferLines()).some(line =>
        line.includes(`echo ${token}`),
      ),
    {
      timeout: 30_000,
      interval: 250,
      timeoutMsg: 'the remote command was not echoed by the shell',
    },
  )
  await browser.waitUntil(
    async () => (await terminalBufferLines()).some(line => line === token),
    {
      timeout: 60_000,
      interval: 300,
      timeoutMsg: `the remote command produced no output line; last lines: ${JSON.stringify(
        (await terminalBufferLines()).slice(-12),
      )}`,
    },
  )
}

describe('RC TASK 04 Stage B — restored GUI, snippet, policy and SSH', () => {
  const failures = []
  const notes = []
  let lastStep = null
  const facts = {
    RESTORE_GUI_APPLIED: false,
    ORIGINAL_PROCESS_EXITED: false,
    NEW_PROCESS_BOOTSTRAPPED: false,
    POST_RESTORE_GUI: false,
    POST_RESTORE_VAULT: false,
    POST_RESTORE_SSH: false,
    POST_RESTORE_COMMAND_EXECUTED: false,
  }

  const step = name => {
    lastStep = name
    notes.push(`step: ${name}`)
  }

  afterEach(function () {
    if (this.currentTest?.state !== 'failed') return
    const fromRunner = process.__guiE2ELastError
    const runnerText =
      fromRunner && fromRunner.title === this.currentTest.title
        ? fromRunner.text
        : null
    const error = this.currentTest.err
    const text =
      runnerText ??
      (typeof error === 'string' ? error : undefined) ??
      error?.message ??
      error?.stack?.split('\n')[0] ??
      String(error ?? '')
    failures.push({
      title: this.currentTest.title,
      error: `${text || '(no error text)'}${lastStep ? ` (during: ${lastStep})` : ''}`,
    })
  })

  after(async () => {
    const verdict = failures.length > 0 ? 'FAIL' : 'PASS'
    await writeEvidence(CASE, {
      ...(failures.length > 0
        ? {
            error: failures
              .map(failure => `${failure.title}: ${failure.error}`)
              .join('\n'),
          }
        : {}),
      verdict,
      extra: { failures, notes, restoreFacts: facts },
    })
    await writeEvidence(SCENARIO_ID, {
      ...(failures.length > 0
        ? {
            error: failures
              .map(failure => `${failure.title}: ${failure.error}`)
              .join('\n'),
          }
        : {}),
      verdict,
      notes: notes.join('\n'),
      extra: {
        stages: [SCENARIO_ID + '-stage-a', CASE],
        restoreFacts: facts,
      },
    })
  })

  it('opens a new process on the restored profile and uses the restored host', async () => {
    step('validate the Stage A contract')
    const contract = await assertStageAContract()
    notes.push(`Stage A contract accepted: ${JSON.stringify(contract)}`)
    facts.RESTORE_GUI_APPLIED = true
    facts.ORIGINAL_PROCESS_EXITED = true
    facts.NEW_PROCESS_BOOTSTRAPPED = true

    step('verify the restored rows and test identity')
    const restored = readRestoreScenarioData(databasePath())
    const backupHost = restored.hosts.find(
      host => host.id === contract.backupHostId,
    )
    const probeHost = restored.hosts.find(
      host => host.id === contract.probeHostId,
    )
    if (!backupHost)
      throw new Error('the backed-up host row is absent in Stage B')
    if (!probeHost)
      throw new Error('the dialog-created host row is absent in Stage B')
    if (restored.hosts.some(host => host.id === RESTORE_EPHEMERAL_HOST_ID)) {
      throw new Error('the host created after the backup exists in Stage B')
    }
    if (!restored.snippets.some(snippet => snippet.id === RESTORE_SNIPPET_ID)) {
      throw new Error('the restored snippet is absent')
    }
    if (
      restored.settings.reconnectBaseDelayMs !== RESTORE_RECONNECT_BASE_MS ||
      restored.settings.reconnectMaxAttempts !== RESTORE_RECONNECT_ATTEMPTS
    ) {
      throw new Error('the reconnect policy is not the backed-up value')
    }
    if (
      backupHost.auth_type !== 'key' ||
      backupHost.private_key_present !== 1
    ) {
      throw new Error(
        'the restored host does not carry the fixture identity key',
      )
    }
    notes.push(`restored fixture host: ${JSON.stringify(backupHost)}`)
    facts.POST_RESTORE_VAULT = true

    step('verify the restored host card in the GUI')
    await goTo('/hosts')
    await waitForText('E2E Local')
    await waitForText('Restore Probe')
    const ephemeralVisible = await browser.execute(
      name => (document.body.textContent ?? '').includes(name),
      RESTORE_EPHEMERAL_HOST_NAME,
    )
    if (ephemeralVisible)
      throw new Error('the post-backup host is visible in the GUI')
    facts.POST_RESTORE_GUI = true

    step('verify the restored snippet in the snippets view')
    await goTo('/snippets')
    await waitForText(RESTORE_SNIPPET_NAME)

    step('verify the restored reconnect policy in Settings')
    await openConnectionSettings()
    const policy = await browser.execute(() => ({
      base:
        document.querySelector('[data-testid="reconnectBaseDelayMs"]')?.value ??
        null,
      attempts:
        document.querySelector('[data-testid="reconnectMaxAttempts"]')?.value ??
        null,
    }))
    notes.push(`GUI reconnect policy: ${JSON.stringify(policy)}`)
    if (
      policy.base !== String(RESTORE_RECONNECT_BASE_MS) ||
      policy.attempts !== String(RESTORE_RECONNECT_ATTEMPTS)
    ) {
      throw new Error(
        `the GUI shows the wrong reconnect policy: ${JSON.stringify(policy)}`,
      )
    }

    step('connect the restored host and execute a remote command')
    const token = `restore-ssh-${Date.now()}`
    await connectRestoredHostAndRun(token)
    facts.POST_RESTORE_SSH = true
    facts.POST_RESTORE_COMMAND_EXECUTED = true
    notes.push(`remote output line: ${token}`)
  })
})
