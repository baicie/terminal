// RC TASK 04 / Stage A — create data, back it up, mutate it, restore through the GUI.
//
// This stage ends normally. The runner verifies the app process it drove is gone, then
// starts Stage B against the same isolated profile with a new WebDriver session. That is
// what makes "the restarted GUI shows the restored data and the restored host still opens
// SSH" observable; the old single-spec version killed its own session and could only read
// SQLite afterwards.

import { existsSync } from 'node:fs'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { browser, expect } from '@wdio/globals'
import { computeSourceFingerprint } from '../../../scripts/check-verification-evidence.mjs'
import { clickControl, openMenuByKeyboard } from '../fixtures/driver.mjs'
import { binaryInfo, writeEvidence } from '../fixtures/evidence.mjs'
import {
  mutateRestoreScenarioData,
  readRestoreScenarioData,
  seedRestoreScenarioData,
} from '../fixtures/restore-scenario.mjs'

const CASE = 'rc-task04-restore-stage-a'
export const EXPECTED_CASES = 1

const SCENARIO_ID = 'rc-task04-restore'
const HOST_NAME = 'Restore Probe'
const BACKUP_HOST_ID = 'e2e-sftp-host'
const EPHEMERAL_HOST_ID = 'restore-ephemeral-host'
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

function backupsPath() {
  return path.join(path.dirname(databasePath()), 'backups')
}

async function goTo(target) {
  await browser.execute(pathname => {
    window.history.pushState({}, '', pathname)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, target)
}

async function openDataTab() {
  await goTo('/settings')
  await browser.waitUntil(
    async () =>
      browser.execute(() => {
        /*
         * The tab is active one render before its panel is mounted, and the panel is
         * lazy. Requiring the panel's own control in the same predicate is what makes
         * "open" mean "the thing we came for is here"; measured on the macOS CI runner,
         * the tab reached `data-state="active"` while `restore-refresh` was still absent.
         */
        const tab = Array.from(document.querySelectorAll('[role="tab"]')).find(
          node => /Data|数据|Données/i.test(node.textContent ?? ''),
        )
        if (!(tab instanceof HTMLElement)) return false
        if (tab.getAttribute('data-state') !== 'active') {
          tab.dispatchEvent(
            new MouseEvent('mousedown', {
              bubbles: true,
              cancelable: true,
              button: 0,
            }),
          )
          tab.click()
        }
        return Boolean(
          document.querySelector('[data-testid="restore-refresh"]'),
        )
      }),
    {
      timeout: 20_000,
      interval: 250,
      timeoutMsg: 'the Data tab never became active',
    },
  )
}

async function createProbeHost() {
  await goTo('/hosts')
  await browser.waitUntil(
    async () =>
      browser.execute(() =>
        Boolean(document.querySelector('[data-testid="hosts-reload"]')),
      ),
    { timeout: 20_000, interval: 250 },
  )
  const marked = await browser.execute(() => {
    const button = Array.from(document.querySelectorAll('button')).find(
      candidate =>
        /new host|新建主机/i.test((candidate.textContent ?? '').trim()),
    )
    if (!(button instanceof HTMLElement)) return false
    button.setAttribute('data-rc-task04-new-host', '1')
    button.focus()
    return document.activeElement === button
  })
  if (!marked) throw new Error('the New Host trigger could not be focused')
  await openMenuByKeyboard(browser, '[data-rc-task04-new-host="1"]')
  const chosen = await browser.execute(() => {
    const item = Array.from(
      document.querySelectorAll('[role="menuitem"]'),
    ).find(node => /ssh host|ssh 主机/i.test((node.textContent ?? '').trim()))
    if (!(item instanceof HTMLElement)) return false
    item.click()
    return true
  })
  if (!chosen) throw new Error('the NEW HOST menu had no SSH Host item')
  await browser.waitUntil(
    async () => browser.execute(() => document.querySelector('#name') !== null),
    {
      timeout: 15_000,
      interval: 200,
      timeoutMsg: 'the New Host dialog never mounted',
    },
  )
  await (await browser.$('#name')).addValue(HOST_NAME)
  await (await browser.$('#hostname')).addValue('127.0.0.1')
  await (await browser.$('#username')).addValue('probe')
  const saved = await browser.execute(() => {
    const dialog = document.querySelector('[role="dialog"]')
    const button = Array.from(dialog?.querySelectorAll('button') ?? []).find(
      candidate =>
        /^(save|保存|enregistrer)$/i.test((candidate.textContent ?? '').trim()),
    )
    if (!(button instanceof HTMLElement)) return false
    button.click()
    return true
  })
  if (!saved) throw new Error('the New Host dialog had no Save button')
}

async function backupsOnDisk() {
  if (!existsSync(backupsPath())) return []
  const { readdirSync, readFileSync } = await import('node:fs')
  return readdirSync(backupsPath())
    .filter(name => name.endsWith('.manifest.json'))
    .map(name => {
      const manifestPath = path.join(backupsPath(), name)
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
      return { manifestPath, createdAt: manifest.createdAt }
    })
    .sort((left, right) => right.createdAt - left.createdAt)
}

async function restoreNewestBackupThroughGui() {
  await openDataTab()
  /*
   * The panel loaded before the backup existed. Its Refresh control is the product's own
   * re-read; clicking it is what a user does after taking a backup in the same tab.
   */
  const refreshed = await browser.execute(() => {
    const button = document.querySelector('[data-testid="restore-refresh"]')
    if (!(button instanceof HTMLElement)) return false
    button.click()
    return true
  })
  if (!refreshed) throw new Error('the restore panel has no Refresh control')
  const listed = await browser
    .waitUntil(
      async () =>
        browser.execute(
          () =>
            document.querySelectorAll('[data-testid="restore-entry"]').length >
            0,
        ),
      { timeout: 20_000, interval: 250 },
    )
    .then(() => true)
    .catch(() => false)
  if (!listed) {
    const observed = await browser.execute(() => ({
      text: (
        document.querySelector('[data-testid="restore-list"]')?.textContent ??
        ''
      ).slice(0, 400),
      listError:
        document.querySelector('[data-testid="restore-list-error"]')
          ?.textContent ?? null,
    }))
    throw new Error(
      `the restore panel listed no backups: ${JSON.stringify(observed)}`,
    )
  }
  /*
   * The backup operation shows a Sonner toast at bottom-right. On macOS CI it was still
   * visible here and covered the restore action, so the hit-test correctly refused the
   * click. Wait for the transient notification to leave; do not click through it.
   */
  await browser.waitUntil(
    async () =>
      browser.execute(
        () => document.querySelector('[data-sonner-toast]') === null,
      ),
    { timeout: 20_000, interval: 250, timeoutMsg: 'the backup toast never cleared' },
  )
  await clickControl(browser, '[data-testid="restore-entry-action"]')
  const confirmShown = await browser
    .waitUntil(
      async () =>
        browser.execute(
          () =>
            document.querySelector('[data-testid="restore-confirm"]') !== null,
        ),
      { timeout: 15_000, interval: 200 },
    )
    .then(() => true)
    .catch(() => false)
  if (!confirmShown) throw new Error('the restore confirmation never opened')
  await clickControl(browser, '[data-testid="restore-confirm-apply"]')
  const applied = await browser
    .waitUntil(
      async () =>
        browser.execute(
          () => document.querySelector('[data-testid="restore-done"]') !== null,
        ),
      { timeout: 60_000, interval: 400 },
    )
    .then(() => true)
    .catch(() => false)
  if (!applied) {
    const observed = await browser.execute(() => ({
      error:
        document.querySelector('[data-testid="restore-error"]')?.textContent ??
        null,
      listError:
        document.querySelector('[data-testid="restore-list-error"]')
          ?.textContent ?? null,
      running:
        document.querySelector('[data-testid="restore-running"]') !== null,
    }))
    throw new Error(
      `the restore did not report success: ${JSON.stringify(observed)}`,
    )
  }
}

describe('RC TASK 04 Stage A — restore through the GUI', () => {
  const failures = []
  const notes = []
  let lastStep = null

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
    await writeEvidence(CASE, {
      ...(failures.length > 0
        ? {
            error: failures
              .map(failure => `${failure.title}: ${failure.error}`)
              .join('\n'),
          }
        : {}),
      verdict: failures.length > 0 ? 'FAIL' : 'PASS',
      extra: { failures, notes },
    })
  })

  it('backs up the profile, mutates it, restores it and leaves Stage B a contract', async () => {
    step('create a host through the product dialog')
    await createProbeHost()
    await browser.waitUntil(
      async () =>
        readRestoreScenarioData(databasePath()).hosts.some(
          host => host.name === HOST_NAME,
        ),
      {
        timeout: 20_000,
        interval: 300,
        timeoutMsg: 'the dialog-created host never reached SQLite',
      },
    )
    const hostRows = readRestoreScenarioData(databasePath()).hosts
    const probe = hostRows.find(host => host.name === HOST_NAME)
    if (probe === undefined) throw new Error('the probe host has no row')

    step('seed a snippet and non-default reconnect policy')
    seedRestoreScenarioData(databasePath())
    const beforeBackup = readRestoreScenarioData(databasePath())
    if (!beforeBackup.hosts.some(host => host.id === BACKUP_HOST_ID)) {
      throw new Error('the fixture host is absent before the backup')
    }
    if (
      !beforeBackup.snippets.some(
        snippet => snippet.id === 'restore-scenario-snippet',
      )
    ) {
      throw new Error('the snippet seed did not land')
    }
    if (
      beforeBackup.settings.reconnectBaseDelayMs !== 7_000 ||
      beforeBackup.settings.reconnectMaxAttempts !== 7
    ) {
      throw new Error(
        `the reconnect seed did not land: ${JSON.stringify(beforeBackup.settings)}`,
      )
    }

    step('take a backup through the Data tab')
    await openDataTab()
    await browser.waitUntil(
      async () =>
        browser.execute(() =>
          Boolean(document.querySelector('[data-testid="backup-now"]')),
        ),
      {
        timeout: 20_000,
        interval: 250,
        timeoutMsg: 'the backup button never mounted',
      },
    )
    const clicked = await browser.execute(() => {
      const button = document.querySelector('[data-testid="backup-now"]')
      if (!(button instanceof HTMLElement)) return false
      button.click()
      return true
    })
    if (!clicked) throw new Error('the backup button could not be clicked')
    let backups = []
    await browser.waitUntil(
      async () => {
        backups = await backupsOnDisk()
        return backups.length > 0
      },
      {
        timeout: 30_000,
        interval: 500,
        timeoutMsg: 'the app wrote no backup manifest',
      },
    )
    expect(backups.length).toBeGreaterThan(0)
    const backupId = path.basename(backups[0].manifestPath)
    notes.push(`backup: ${backupId}`)

    step('mutate the hosts, snippet and reconnect policy')
    mutateRestoreScenarioData(databasePath(), {
      backupHostId: BACKUP_HOST_ID,
      deleteHostIds: [probe.id],
    })
    const mutated = readRestoreScenarioData(databasePath())
    if (
      mutated.hosts.some(
        host => host.id === BACKUP_HOST_ID || host.id === probe.id,
      )
    ) {
      throw new Error('the backed-up hosts survived the mutation')
    }
    if (!mutated.hosts.some(host => host.id === EPHEMERAL_HOST_ID)) {
      throw new Error('the post-backup host was not created')
    }
    if (
      mutated.snippets.some(
        snippet => snippet.id === 'restore-scenario-snippet',
      )
    ) {
      throw new Error('the backed-up snippet survived the mutation')
    }
    if (
      mutated.settings.reconnectBaseDelayMs !== 250 ||
      mutated.settings.reconnectMaxAttempts !== 2
    ) {
      throw new Error('the reconnect policy was not changed before the restore')
    }

    step('restore the backup through the Data tab')
    await restoreNewestBackupThroughGui()

    step('verify the restored file')
    const restored = readRestoreScenarioData(databasePath())
    if (!restored.hosts.some(host => host.id === BACKUP_HOST_ID)) {
      throw new Error('the backed-up fixture host is absent after the restore')
    }
    if (!restored.hosts.some(host => host.id === probe.id)) {
      throw new Error('the dialog-created host is absent after the restore')
    }
    if (restored.hosts.some(host => host.id === EPHEMERAL_HOST_ID)) {
      throw new Error('the host created after the backup survived the restore')
    }
    if (
      !restored.snippets.some(
        snippet => snippet.id === 'restore-scenario-snippet',
      )
    ) {
      throw new Error('the snippet is absent after the restore')
    }
    if (
      restored.settings.reconnectBaseDelayMs !== 7_000 ||
      restored.settings.reconnectMaxAttempts !== 7
    ) {
      throw new Error('the reconnect policy is not the backed-up value')
    }

    step('write the Stage B contract')
    const binary = binaryInfo()
    if (typeof binary.sha256 !== 'string')
      throw new Error('the binary has no sha256')
    const sourceFingerprint =
      process.env.GUI_E2E_SOURCE_FINGERPRINT ??
      (await computeSourceFingerprint())
    const profileHome = process.env.GUI_E2E_HOME
    if (!profileHome) throw new Error('GUI_E2E_HOME is unset')
    const contract = {
      schemaVersion: 1,
      runId: process.env.GUI_E2E_RUN_ID ?? null,
      invocationId: process.env.GUI_E2E_INVOCATION_ID ?? null,
      scenarioId: SCENARIO_ID,
      profileId: path.basename(profileHome),
      backupId,
      backupHostId: BACKUP_HOST_ID,
      probeHostId: probe.id,
      credentialSource: 'hosts.private_key (fixture identity)',
      sourceFingerprint,
      binarySha256: binary.sha256,
      binaryPath: binary.path,
      platform: `${process.platform}-${process.arch}`,
      recordedAt: new Date().toISOString(),
    }
    mkdirSync(path.dirname(STAGE_A_CONTRACT), { recursive: true })
    writeFileSync(STAGE_A_CONTRACT, `${JSON.stringify(contract, null, 2)}\n`)
    notes.push(`Stage A contract: ${JSON.stringify(contract)}`)
  })
})
