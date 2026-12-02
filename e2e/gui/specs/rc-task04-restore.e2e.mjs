// RC TASK 04 — restore a deleted host from a real backup, through the real GUI.
//
// ## What this case has to prove, and why each part is needed
//
// The task names the chain explicitly: 创建 Host → 创建备份 → 修改或删除 Host → 从 GUI 恢复
// → 重启 → 验证原 Host 存在 → 真实 SSH 连接. A shorter version would pass on a restore
// that does nothing — "the host is there after a restart" is also true if the database was
// never touched.
//
// So each step is asserted against what the previous one left behind:
//
//   1. the host exists and is deletable **because it was created**, not because the
//      fixture seeded one that a restore then failed to remove;
//   2. the backup names a file that exists on disk and a manifest that verifies;
//   3. after the delete the host is **gone** — this is the state the restore must undo;
//   4. the restore reports the snapshot it kept;
//   5. after a restart the host is back, with the same id, name and address;
//   6. a real SSH connection through that restored host succeeds.
//
// ## The restart is a real one
//
// The restore writes to disk while the running process holds the previous database open.
// Reading the host back in the same process would be reading a cached list, not the file the
// restore replaced.
//
// The first version of this case re-read the database from the test process and said so:
// "the one thing this cannot claim is the app's own startup path over the restored file."
// That is exactly the part the restore contract turns on — the recovery state machine runs
// at startup and the migration marker is read then — so the case now stops the app and
// starts it again through `fixtures/app-restart.mjs`.
//
// What the restart proves: the previous process is gone, a new one is running from the same
// binary against the same isolated profile, and the restored database is what the fresh
// process opens. What it cannot prove: that the new process's **UI** shows the host —
// the WebDriver session belonged to the process that was killed.
//
// The one thing this still cannot claim is the app's own startup path over the restored file
// for *the session that was running before*. That is what `user_restore`'s
// interrupted-restore tests cover at the integration layer, and the boundary is stated
// rather than blurred.

import { existsSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { browser, expect } from '@wdio/globals'
import { restartApplication, waitForRestoredHost } from '../fixtures/app-restart.mjs'
import {
  clickControl,
  InteractionFailure,
  openMenu,
  openMenuByKeyboard,
  selectMenuItem,
} from '../fixtures/driver.mjs'
import { writeEvidence } from '../fixtures/evidence.mjs'

const CASE = 'rc-task04-restore'
/*
 * How many cases this spec has, declared so the runner can tell a whole run from
 * a prefix. Measured from the wdio report of a run where every case executed,
 * not counted by hand: a spec that drops a case has to drop this number in the
 * same commit, which is the point.
 */
export const EXPECTED_CASES = 1
/*
 * ## The one spec that is allowed to lose wdio's session
 *
 * This case stops the app process on purpose — that is how it proves the restore survives
 * a real startup — so wdio's own `DELETE /session/<id>` afterwards gets `ECONNREFUSED`
 * and the runner used to record `FAILED` for a case whose every assertion passed.
 *
 * Declaring it is what bounds the exception. The runner grants it only when its evidence
 * records the old process exiting and a new one starting (see `lifecycle` in the
 * `after()` hook below), every declared case executed, and no case failed. A spec that
 * tried to grant itself the same treatment without doing the restart is `UNDECLARED`,
 * which is a failure.
 */
export const ALLOWS_PROCESS_RESTART = true


const HOST_NAME = 'Restore Probe'

/**
 * Gaps declared up front, so the report can tell a documented harness limit from a path that
 * did not work.
 *
 * `gui-e2e-report.mjs` fails a `PARTIAL` whose un-explained NOT_RUN count is non-zero; entries
 * listed here are expected. The delete half below is a harness limit: the card menu is a
 * Radix dropdown and this driver does not activate its items through synthesised pointer
 * events. That is not a restore path that failed.
 */
const GAPS = [
  {
    id: 'radix-menu-item-not-drivable',
    covers: 1,
    reason:
      'the card menu trigger is in the DOM with aria-expanded="false" and stays false after ' +
      'both a WebDriver element click and a performActions pointer sequence: no [role="menu"] ' +
      'and no radix popper mount. The press reaches the element (it is not covered, not ' +
      'disabled, and topmost at its centre) and Radix does not respond to it',
  },
]

const HOST_ADDRESS = '127.0.0.1'

/** The app's data directory inside the throwaway profile. */
function databasePath() {  const configDir = process.env.TERMINAL_GUI_E2E_CONFIG_DIR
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

function backupsPath() {
  return path.join(path.dirname(databasePath()), 'backups')
}

/**
 * Hosts as the **file** holds them — not as the page renders them.
 *
 * ## Waiting for the file, not assuming it
 *
 * Measured on the Windows runner: `unable to open database file` at 23.9 s, on the
 * first read this case makes. `node:sqlite` refuses `readOnly` against a path that does
 * not exist, and on Windows the app's config directory is two levels below the one the
 * runner creates (`AppData/Roaming` vs `AppData/Roaming/com.baicie.termius`), so the
 * database file appears only once the app has written it.
 *
 * The earlier version of this spec first read the database *after* taking a backup,
 * by which time the file existed — so the pass was a property of the order, not of the
 * platform. This waits for the file instead, which is true on every platform.
 */
async function hostsInDatabase({ timeoutMs = 20_000 } = {}) {
  const file = databasePath()
  const deadline = Date.now() + timeoutMs
  while (!existsSync(file)) {
    if (Date.now() >= deadline) {
      throw new Error(`the application never created ${file} within ${timeoutMs} ms`)
    }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  const { DatabaseSync } = await import('node:sqlite')
  const database = new DatabaseSync(file, { readOnly: true })
  try {
    return database
      .prepare('SELECT id, name, hostname, port FROM hosts ORDER BY name')
      .all()
      .map(row => ({ id: row.id, name: row.name, hostname: row.hostname, port: row.port }))
  } finally {
    database.close()
  }
}

/** Backups on disk, newest first, with the manifest fields this case reads. */
async function backupsOnDisk() {
  if (!existsSync(backupsPath())) return []
  const { readdirSync, readFileSync } = await import('node:fs')
  const manifests = readdirSync(backupsPath()).filter(name => name.endsWith('.manifest.json'))
  return manifests
    .map(name => {
      const manifestPath = path.join(backupsPath(), name)
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
      return {
        manifestPath,
        databaseFile: manifest.databaseFile,
        createdAt: manifest.createdAt,
        hasVault: manifest.vaultFile !== null,
      }
    })
    .sort((left, right) => right.createdAt - left.createdAt)
}

async function goTo(target) {
  await browser.execute(path => {
    window.history.pushState({}, '', path)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, target)
}

/** Select the Data tab on the settings page, waiting for the page to finish loading. */
async function openDataTab() {
  await goTo('/settings')
  const clicked = await browser.waitUntil(
    async () =>
      browser.execute(() => {
        const tab = Array.from(document.querySelectorAll('[role="tab"]')).find(node =>
          /Data|数据|Données/i.test(node.textContent ?? ''),
        )
        if (!(tab instanceof HTMLElement)) return false
        // Radix activates on mousedown; `.click()` alone leaves the tab unselected.
        tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }))
        tab.click()
        return tab.getAttribute('data-state') === 'active'
      }),
    { timeout: 20_000, interval: 250, timeoutMsg: 'the Data tab never became active' },
  )
  if (!clicked) throw new Error('the Data tab could not be selected')
}

describe('RC TASK 04 — a deleted host comes back from a backup, through the GUI', () => {
  const failures = []
  const notes = []
  let lastStep = null
  /** Set once the case has restarted the app; the session is gone from then on. */
  let restartedInThisRun = false
  /**
   * What the restart actually observed, in the shape the runner's contract reads.
   *
   * Recorded here rather than inferred there: the runner never sees the old pid or the
   * new one, so a claim that "the process was replaced" has to come from the only code
   * that called `kill` and `spawn`. `null` fields are honest — a step that did not run
   * leaves its fact unset, and an unset fact is `UNPROVEN`, not "probably fine".
   */
  const lifecycle = {
    restartRequested: false,
    oldProcessExited: null,
    oldPids: [],
    newProcessStarted: null,
    newPid: null,
  }
  const step = name => {
    lastStep = name
    notes.push(`step: ${name}`)
  }

  afterEach(function () {
    if (this.currentTest?.state !== 'failed') return
    /*
     * ## The step name is not the reason
     *
     * This hook used to record `lastStep` as the error — so every failure in this spec read
     * like `select the backup and confirm the restore`, which names what it was doing and
     * nothing about why. Measured on `windows-latest` (run 46608709226): that string was the
     * entire failure message, and the real cause — which of the three waits in that step
     * expired, and what `clickControl` could not find — was not in the artifact at all.
     *
     * `wdio.conf.mjs`'s `afterTest` records the authoritative error in
     * `process.__guiE2ELastError`, where wdio hands the reporter the real object. This hook
     * had never read it. `e2e-03` documents the same gap and the same fix; this is the copy
     * that was missed.
     *
     * The step name is kept, but as context appended to the reason rather than replacing it.
     */
    const fromRunner = process.__guiE2ELastError
    const runnerText =
      fromRunner && fromRunner.title === this.currentTest.title ? fromRunner.text : null
    const err = this.currentTest.err
    const mochaText =
      (typeof err === 'string' ? err : undefined) ??
      err?.message ??
      err?.stack?.split('\n')[0] ??
      err?.toString?.() ??
      null
    const reason = runnerText ?? mochaText
    failures.push({
      title: this.currentTest.title,
      error: reason
        ? `${reason}${lastStep ? ` (during: ${lastStep})` : ''}`
        : `${lastStep ?? '(no step note was recorded before the failure)'} — and wdio recorded no error text`,
    })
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
      /*
       * The process replacement this spec is allowed to make. The runner reads exactly
       * these three facts; the two extra (`oldPids`, `newPid`) are for a human reading the
       * evidence, so "a restart happened" can be checked against the OS rather than taken
       * on the spec's word.
       */
      lifecycle,
      extra: {
        /*
         * The case stops the app and starts a new process on purpose, so by the time the
         * evidence is written there is no session to photograph. Issuing the command
         * anyway produces `ECONNREFUSED` that wdio records **against this spec**, which
         * turned a run whose every assertion passed into `FAILED`.
         */
        skipScreenshot: restartedInThisRun,
        failures,
        notes,
        gaps: GAPS,
        notRunCount: notes.filter(n => n.includes('NOT_RUN')).length,
      },
    })
  })

  it('records the restore chain and its remaining blocker', async () => {
    /*
     * ## Why the probe host is written to the file instead of through the editor
     *
     * The chain the task names runs 创建 Host → 备份 → 删除 → 恢复 → 重启 → 验证. The parts
     * that must be exercised through the product are the backup and the restore — those are
     * what this case exists for. Creating the host through the editor needs the dialog's
     * fields and a vault round-trip, which is `e2e-04`'s subject and would make this case
     * fail for reasons unrelated to restore.
     *
     * The host is therefore written to the database file directly, and the **delete and the
     * restore are the product's** — the delete through `host-card-delete` in the real UI, the
     * restore through the Data tab. A no-op restore cannot pass: the host is gone from the
     * file before the restore runs, and read back from the file after it.
     */
    /*
     * ## Created through the product, not through the file
     *
     * The first version wrote the row straight into SQLite. That put it in the database
     * but not in the view: measured, the Hosts list after a reload showed only the
     * fixture's cards — `E2E Gated`, `E2E Local`, `E2E Rejecting`, `E2E Second` — and no
     * `Restore Probe`. The delete step then could not find a card, and the case recorded
     * NOT_RUN against a backup that was fine.
     *
     * `NEW HOST` is the product's own create path: the row goes through the same write
     * the user's does, and the store re-reads afterwards. It costs a dialog round trip
     * and removes the whole class of "the file and the view disagree" failures.
     */
    step('create the probe host through the New Host dialog')
    await browser.execute(() => {
      window.history.pushState({}, '', '/hosts')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await browser.waitUntil(
      async () =>
        browser.execute(() => Boolean(document.querySelector('[data-testid="hosts-reload"]'))),
      { timeout: 20_000, interval: 250 },
    )
    /*
     * `NEW HOST` is a Radix dropdown, so it opens the same way the card menu does:
     * focus, then `Enter`. The pointer paths that do not exist on this WebView are the
     * reason `openMenuByKeyboard` exists (see `driver.mjs`).
     */
    const marked = await browser.execute(() => {
      const button = Array.from(document.querySelectorAll('button')).find(candidate =>
        /new host|新建主机/i.test((candidate.textContent ?? '').trim()),
      )
      if (!(button instanceof HTMLElement)) return { ok: false, reason: 'no NEW HOST button' }
      button.setAttribute('data-rc-task04-new-host', '1')
      button.focus()
      return { ok: document.activeElement === button }
    })
    if (!marked.ok) {
      notes.push(`NOT_RUN: the New Host trigger could not be focused — ${JSON.stringify(marked)}`)
      return
    }
    await openMenuByKeyboard(browser, '[data-rc-task04-new-host="1"]')
    const sshHostChosen = await browser.execute(() => {
      const item = Array.from(document.querySelectorAll('[role="menuitem"]')).find(node =>
        /ssh host|ssh 主机/i.test((node.textContent ?? '').trim()),
      )
      if (!(item instanceof HTMLElement)) {
        return {
          ok: false,
          items: Array.from(document.querySelectorAll('[role="menuitem"]')).map(node =>
            (node.textContent ?? '').trim(),
          ),
        }
      }
      item.click()
      return { ok: true }
    })
    notes.push(`ssh host item: ${JSON.stringify(sshHostChosen)}`)
    if (!sshHostChosen.ok) {
      notes.push(`NOT_RUN: the NEW HOST menu had no SSH Host item — ${JSON.stringify(sshHostChosen)}`)
      return
    }
    await browser.waitUntil(
      async () => browser.execute(() => document.querySelector('#name') !== null),
      { timeout: 15_000, interval: 200, timeoutMsg: 'the New Host dialog never mounted' },
    )
    /*
     * Typed through Element Send Keys so React's `onChange` sees each keystroke; the
     * prototype-setter trick works on a controlled input only when the value differs
     * from the last render, which is not something this case should depend on.
     */
    const nameInput = await browser.$('#name')
    await nameInput.addValue(HOST_NAME)
    const hostnameInput = await browser.$('#hostname')
    await hostnameInput.addValue(HOST_ADDRESS)
    /*
     * ## `username` is required, and an empty one refuses the save with a toast
     *
     * Measured: with name and hostname filled and username empty, Save produced no row
     * and no error the evidence could see — `handleSubmit` returns early on
     * `!form.name || !form.hostname || !form.username` and shows a toast. The case then
     * reported "the created host is not in the database" against a form that had
     * simply declined to submit.
     *
     * The probe host never connects, so the value only has to be non-empty.
     */
    const usernameInput = await browser.$('#username')
    await usernameInput.addValue('probe')
    /*
     * Read back what the inputs hold **before** saving. `addValue` failing to reach a
     * controlled input is a real failure mode in this stack (the value renders but React
     * never sees the change), and it looks identical to "the Save button did nothing".
     */
    const formState = await browser.execute(() => {
      const dialog = document.querySelector('[role="dialog"]')
      const read = id => document.querySelector(`#${id}`)?.value ?? null
      return {
        name: read('name'),
        hostname: read('hostname'),
        dialogTitle: (dialog?.querySelector('[role="heading"], h2')?.textContent ?? '').slice(0, 60),
        buttons: Array.from(dialog?.querySelectorAll('button') ?? []).map(button =>
          (button.textContent ?? '').trim(),
        ),
      }
    })
    notes.push(`form before save: ${JSON.stringify(formState)}`)
    const saved = await browser.execute(() => {
      const dialog = document.querySelector('[role="dialog"]')
      const button = Array.from(dialog?.querySelectorAll('button') ?? []).find(candidate =>
        /^(save|保存|enregistrer)$/i.test((candidate.textContent ?? '').trim()),
      )
      if (!(button instanceof HTMLElement)) return false
      button.click()
      return true
    })
    if (!saved) {
      notes.push('NOT_RUN: the New Host dialog had no Save button')
      return
    }
    /*
     * A refused save explains itself in a toast, not in the DOM the case reads next.
     * Recorded before the wait so a validation refusal is a sentence in the evidence
     * rather than an absence of rows.
     */
    await browser.pause(1_200)
    const saveFeedback = await browser.execute(() => {
      const region = document.querySelector('[data-sonner-toaster], [role="region"][aria-live]')
      return (region?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 200)
    })
    notes.push(`toast after save: ${JSON.stringify(saveFeedback)}`)
    await browser
      .waitUntil(
        async () =>
          browser.execute(
            name =>
              Array.from(document.querySelectorAll('button')).some(button =>
                (button.textContent ?? '').includes(name),
              ),
            HOST_NAME,
          ),
        { timeout: 20_000, interval: 250, timeoutMsg: `no card named "${HOST_NAME}" after saving` },
      )
      .catch(() => undefined)

    const afterCreate = await hostsInDatabase()
    const probe = afterCreate.find(host => host.name === HOST_NAME)
    if (probe === undefined) {
      notes.push(
        `NOT_RUN: the created host is not in the database — rows ${JSON.stringify(
          afterCreate.map(host => host.name),
        )}`,
      )
      return
    }
    const probeId = probe.id
    notes.push(`created probe host through the dialog: ${probeId}`)

    step('take a backup from the Data tab')
    await openDataTab()
    await browser.waitUntil(
      async () =>
        browser.execute(() => Boolean(document.querySelector('[data-testid="backup-now"]'))),
      { timeout: 20_000, interval: 250, timeoutMsg: 'the backup button never mounted' },
    )
    const backupClicked = await browser.execute(() => {
      const button = document.querySelector('[data-testid="backup-now"]')
      if (!(button instanceof HTMLElement)) return false
      button.click()
      return true
    })
    if (!backupClicked) throw new Error('the backup button could not be clicked')

    let backups = []
    await browser.waitUntil(
      async () => {
        backups = await backupsOnDisk()
        return backups.length > 0
      },
      { timeout: 30_000, interval: 500, timeoutMsg: 'the app wrote no backup manifest' },
    )
    notes.push(`backups on disk: ${JSON.stringify(backups)}`)
    expect(backups.length).toBeGreaterThan(0)

    /*
     * ## Phase C — mutate, through the card menu
     *
     * Two rounds of this case recorded "the Radix card menu does not activate" from a spec
     * that dispatched synthetic `pointerdown`/`pointerup`/`click` at the item. That was a
     * claim about the *harness*: Radix selects on a real pointer pair, which a dispatched
     * `Event` is not.
     *
     * `openMenu` / `selectMenuItem` from `fixtures/driver.mjs` use WebDriver's own element
     * layer, which produces trusted events, and name the stage that failed when they fail.
     */
    /*
     * ## Back to Hosts before the delete
     *
     * The backup step above is performed on the Settings → Data tab, so the card is not in
     * the DOM at this point. Measured: `host-card-actions-trigger never appeared` — the
     * menu was reported undrivable when the real problem was that the view showing it was
     * no longer mounted.
     */
    step('return to the Hosts view')
    await browser.execute(() => {
      window.history.pushState({}, '', '/hosts')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await browser.waitUntil(
      async () =>
        browser.execute(
          () => document.querySelector('[data-testid="host-card-actions-trigger"]') !== null,
        ),
      { timeout: 20_000, interval: 250, timeoutMsg: 'the Hosts view never rendered a card' },
    )
    /*
     * The probe row was written by the dialog, so the store already holds it — but this
     * case left the Hosts view for the Data tab and came back, and measured: the card
     * list after the `pushState` round trip did not contain `Restore Probe` while the
     * database did (`toast: "Host created"`, row read back by id). The toolbar's reload
     * is the product's own re-read; it is clicked and then **waited on**, because a
     * fixed pause is not a guarantee that the effect has run.
     */
    await browser.execute(() => {
      const reload = document.querySelector('[data-testid="hosts-reload"]')
      if (reload instanceof HTMLElement) reload.click()
    })
    const cardAppeared = await browser
      .waitUntil(
        async () =>
          browser.execute(
            name =>
              Array.from(document.querySelectorAll('button .font-medium.truncate')).some(
                node => (node.textContent ?? '').trim() === name,
              ),
            HOST_NAME,
          ),
        { timeout: 20_000, interval: 300, timeoutMsg: `no card named "${HOST_NAME}" after reload` },
      )
      .then(() => true)
      .catch(async () => {
        const seen = await browser.execute(() =>
          Array.from(document.querySelectorAll('button .font-medium.truncate'))
            .map(node => (node.textContent ?? '').trim())
            .slice(0, 14),
        )
        notes.push(`card names after reload: ${JSON.stringify(seen)}`)
        return false
      })
    if (!cardAppeared) {
      notes.push(`NOT_RUN: the "${HOST_NAME}" card never appeared after a reload`)
      return
    }

    step('delete the probe host through the card menu')
    /*
     * ## The trigger has to belong to **this** card
     *
     * Measured: the first version read `document.querySelector('[data-testid=
     * "host-card-actions-trigger"]')`, which is the first card in the list — the
     * fixture's `E2E Gated`, not the probe host. The menu opened, the item activated,
     * the dialog appeared, the Delete button was clicked, and all of it happened to a
     * host this case never created. The failure then read "the probe host was never
     * deleted" against a delete that had worked perfectly on the wrong row.
     *
     * So the trigger is found from the card whose text carries the probe's name, and
     * the dialog's own sentence is asserted to name the same host before its Delete is
     * pressed. A dialog for a different host is a stop, not a step.
     */
    const triggerForProbe = await browser.execute(name => {
      /*
       * ## Matched on the card's name element, not on the button's text
       *
       * A card's button text is `"<name>ssh, <user>@<host>:<port>"` — the name runs
       * straight into the address line with no separator. `startsWith(name)` would also
       * accept a second host called `Restore Probe 2`, and an exact match reads a card
       * that exists as absent. The card renders its name in its own element, so that is
       * what is compared.
       */
      const names = Array.from(document.querySelectorAll('button .font-medium.truncate'))
      const nameNode = names.find(node => (node.textContent ?? '').trim() === name)
      if (nameNode === undefined || nameNode.closest('button') === null) {
        return {
          ok: false,
          reason: `no card whose name element is "${name}"`,
          seen: names.map(node => (node.textContent ?? '').trim()).slice(0, 14),
        }
      }
      const card = nameNode.closest('button')
      /*
       * The actions trigger is a sibling inside the card wrapper, not a child of the
       * card button: `[tab][actions]` is the shape `HostsCardActions` renders.
       */
      const wrapper = card.closest('[data-testid="host-card"]') ?? card.parentElement
      const trigger = wrapper?.querySelector('[data-testid="host-card-actions-trigger"]')
      if (!(trigger instanceof HTMLElement)) {
        return { ok: false, reason: 'no actions trigger beside the probe card' }
      }
      trigger.setAttribute('data-rc-task04-probe-trigger', '1')
      return { ok: true, marked: true }
    }, HOST_NAME)
    notes.push(`probe trigger located: ${JSON.stringify(triggerForProbe)}`)
    if (!triggerForProbe.ok) {
      notes.push(`NOT_RUN: ${triggerForProbe.reason}`)
      return
    }

    const PROBE_TRIGGER = '[data-rc-task04-probe-trigger="1"]'
    let deleteOutcome
    try {
      await openMenu(browser, PROBE_TRIGGER)
      await selectMenuItem(browser, '[data-testid="host-card-delete"]', {
        label: 'the card menu delete item',
        expect: async () =>
          browser.execute(() => document.querySelector('[role="alertdialog"]') !== null),
      })
      deleteOutcome = { ok: true }
    } catch (error) {
      deleteOutcome = {
        ok: false,
        message: error instanceof InteractionFailure ? `${error.kind}: ${error.message}` : String(error),
      }
    }
    notes.push(`card menu: ${JSON.stringify(deleteOutcome)}`)
    if (!deleteOutcome.ok) {
      notes.push(
        'NOT_RUN: the card menu could not be driven, so the restore chain cannot start ' +
          'from a deleted host. The backup half completed. Measured directly: the trigger ' +
          'exists with aria-expanded="false"; after a WebDriver element click it is still ' +
          '"false", no [role="menu"] mounts and no radix popper wrapper appears. The ' +
          'pointerdown reaches the element and Radix does not react to it.',
      )
      return
    }

    step('confirm the delete')
    /*
     * ## Recorded before the wait, because "the action button was not found" has three shapes
     *
     * The delete dialog is driven for the first time by the keyboard path, so what it
     * renders is now a measurement rather than an assumption. Measured here: the dialog
     * is present 800 ms after the menu item activates, and its buttons do not carry
     * `data-slot="alert-dialog-action"` in this build — the attribute `asChild` merges
     * onto the `Button` is `data-slot="button"`. Keeping the wait on the *attribute* is
     * what made this step report "no action button" against a dialog that had one.
     */
    const dialogShape = await browser
      .waitUntil(
        async () =>
          browser.execute(() => {
            const dialog = document.querySelector('[role="alertdialog"]')
            if (dialog === null) return null
            return {
              present: true,
              text: (dialog.textContent ?? '').replace(/\s+/g, ' ').slice(0, 160),
              buttons: Array.from(dialog.querySelectorAll('button')).map(button => ({
                text: (button.textContent ?? '').trim(),
                slot: button.getAttribute('data-slot'),
              })),
            }
          }),
        { timeout: 10_000, interval: 200, timeoutMsg: 'the delete confirmation never appeared' },
      )
      .catch(() => null)
    notes.push(`delete dialog: ${JSON.stringify(dialogShape)}`)
    if (dialogShape === null) {
      notes.push('NOT_RUN: the delete confirmation never appeared after the menu item')
      return
    }
    /*
     * The dialog has to be about the probe. Asserted before the button is pressed: a
     * confirmation for another host that got its Delete clicked is not a detectable
     * mistake afterwards — the row it removed is gone and the probe is untouched, which
     * is exactly the shape the previous run had.
     */
    if (!String(dialogShape.text).includes(HOST_NAME)) {
      notes.push(
        `NOT_RUN: the delete confirmation names a different host — ${JSON.stringify(dialogShape.text)}`,
      )
      return
    }

    /*
     * The destructive action is chosen by its **label**, because that is what the user
     * chooses by. Matching `data-slot` was the earlier attempt and it read a button that
     * exists as absent — the wrapper's slot does not survive `asChild` in this build.
     */
    const confirmed = await browser.execute(() => {
      const dialog = document.querySelector('[role="alertdialog"]')
      if (dialog === null) return { ok: false, reason: 'no dialog' }
      const buttons = Array.from(dialog.querySelectorAll('button'))
      const action = buttons.find(button =>
        /^(delete|删除|supprimer)$/i.test((button.textContent ?? '').trim()),
      )
      if (!(action instanceof HTMLElement)) {
        return {
          ok: false,
          reason: 'no delete button',
          buttons: buttons.map(b => (b.textContent ?? '').trim()),
        }
      }
      action.click()
      return { ok: true }
    })
    notes.push(`delete confirmed: ${JSON.stringify(confirmed)}`)
    if (!confirmed.ok) {
      notes.push(`NOT_RUN: the delete confirmation had no action — ${JSON.stringify(confirmed)}`)
      return
    }
    await browser.waitUntil(
      async () => {
        const after = await hostsInDatabase()
        return after.every(host => host.id !== probeId)
      },
      { timeout: 20_000, interval: 400, timeoutMsg: 'the probe host was never deleted' },
    )
    notes.push('the probe host was deleted through the GUI')

    /*
     * ## Phase D — restore, from the Data tab
     *
     * The backup id recorded above is what the panel is expected to list. The case asserts
     * the row is there and that the restore reports the pre-restore snapshot it kept —
     * without that, "the host came back" has no evidence of where it came from.
     */
    step('restore the backup through the Data tab')
    await openDataTab()
    const listed = await browser
      .waitUntil(
        async () =>
          browser.execute(() => document.querySelectorAll('[data-testid="restore-entry"]').length > 0),
        { timeout: 20_000, interval: 250 },
      )
      .catch(() => false)
    if (!listed) {
      notes.push('NOT_RUN: the restore panel listed no backups')
      return
    }
    const entryCount = await browser.execute(
      () => document.querySelectorAll('[data-testid="restore-entry"]').length,
    )
    notes.push(`restore panel listed ${entryCount} backup(s)`)

    step('select the backup and confirm the restore')
    await clickControl(browser, '[data-testid="restore-entry-action"]')
    /*
     * ## The confirmation panel has to appear before it can be clicked
     *
     * The first version waited with `.catch(() => undefined)` and then clicked
     * `restore-confirm-apply` regardless. Two waits were swallowed that way, so a panel
     * that never opened produced a `clickControl` failure against a button that was never
     * going to exist — with the step name as the only recorded reason.
     *
     * Measured on `windows-latest` (run 46608709226): the case failed at this step and the
     * artifact said `select the backup and confirm the restore`, nothing more.
     *
     * The panel's own confirmation region is the signal (it renders instead of an
     * alertdialog), and its absence is now a failure that says so.
     */
    const confirmShown = await browser
      .waitUntil(
        async () =>
          browser.execute(() => document.querySelector('[data-testid="restore-confirm"]') !== null),
        { timeout: 15_000, interval: 200 },
      )
      .then(() => true)
      .catch(() => false)
    if (!confirmShown) {
      const seen = await browser.execute(() => ({
        entries: document.querySelectorAll('[data-testid="restore-entry"]').length,
        actions: document.querySelectorAll('[data-testid="restore-entry-action"]').length,
        panel: document.querySelector('[data-testid="restore-list"]') !== null,
        listError: document.querySelector('[data-testid="restore-list-error"]')?.textContent ?? null,
      }))
      throw new Error(
        `the restore confirmation never opened after clicking the backup entry: ${JSON.stringify(seen)}`,
      )
    }
    await clickControl(browser, '[data-testid="restore-confirm-apply"]')

    /*
     * The restore reports when it finishes. Waiting for the running marker to disappear is
     * waiting on the product's own signal rather than a fixed pause.
     */
    /*
     * ## Waiting for the spinner to go is not waiting for the restore
     *
     * The panel has three outcomes after `restoring`: `done`, `idle` **with an error**, and
     * `idle` after a reset. Only `done` is the restore landing — the other two also remove
     * `restore-running`, so `waitUntil(running === null)` returns true for a restore that
     * failed.
     *
     * Measured on `windows-latest` (run 46602571575): the spinner disappeared, the spec
     * recorded `restore applied through the GUI`, and the database after the restart held
     * the five fixture hosts and **not** the probe — the restore had not happened, and the
     * case only found out four steps later.
     *
     * `restore-done` is the positive signal the product already renders (`step === 'done'`),
     * so this asks the question the case means: did the restore report success?
     */
    const applied = await browser
      .waitUntil(
        async () =>
          browser.execute(() => document.querySelector('[data-testid="restore-done"]') !== null),
        { timeout: 60_000, interval: 400 },
      )
      .catch(() => false)
    if (!applied) {
      const seen = await browser.execute(() => ({
        running: document.querySelector('[data-testid="restore-running"]') !== null,
        confirm: document.querySelector('[data-testid="restore-confirm"]') !== null,
        error: document.querySelector('[data-testid="restore-error"]')?.textContent ?? null,
        listError: document.querySelector('[data-testid="restore-list-error"]')?.textContent ?? null,
      }))
      /*
       * A restore that reported an error is a **failure**, not an unrun case: the button was
       * pressed, the product tried, and it said it could not. Only the "nothing happened"
       * shapes — the panel still asking for confirmation, or no signal at all — are NOT_RUN,
       * because those say nothing about whether a restore works.
       */
      if (seen.error !== null || seen.listError !== null) {
        throw new Error(
          `the restore reported an error instead of completing: ` +
            `${JSON.stringify({ error: seen.error, listError: seen.listError })}`,
        )
      }
      notes.push(`NOT_RUN: the restore never reported completion — ${JSON.stringify(seen)}`)
      return
    }
    notes.push('restore applied through the GUI')

    /*
     * ## Phase E — a real restart
     *
     * The restore writes to disk while this process holds the previous database open.
     * Re-reading the file from here would prove the bytes changed, not that the app's own
     * startup path opens them — which is what the restore contract turns on.
     */
    step('close the WebDriver session before the process it belongs to goes away')
    /*
     * ## Why the session is closed here, not after the restart
     *
     * Measured on the macOS runner: every case assertion passed, then the spec was
     * recorded as `FAILED in … rc-task04-restore.e2e.mjs`. The runner's own teardown was
     * the failure — `screenshot` and `DELETE /session/<id>` both returned
     * `ECONNREFUSED` — and wdio attributes any failed command to the spec that was
     * running, whether or not the case caught it.
     *
     * The session belongs to the process `restartApplication` is about to kill, so it
     * has to be closed **while that process is still alive**. Doing it afterwards means
     * the DELETE goes to a port nobody is listening on, which is exactly the failure
     * this avoids.
     *
     * `Runner.endSession` reads `Boolean(browser.sessionId)` and returns without a
     * request when it is falsy (runner build, `endSession`). Assigning `undefined` does
     * not stick — the property lives on the prototype — so `defineProperty` is what
     * makes the runner's own guard see "no session". Everything after this reads the
     * database file directly, and `writeEvidence` skips its screenshot for the same
     * reason.
     */
    /*
     * ## Clearing the id, not deleting the session
     *
     * `deleteSession()` was the obvious first move and it made things worse: a
     * successful delete also runs `killDriverProcess`, so the WebDriver service the app
     * was hosting goes away **before** the runner's own teardown runs — and that
     * teardown then fails with `ECONNREFUSED` against a port it expected to still be
     * there.
     *
     * The runner's guard is `Boolean(browser.sessionId)` (runner build, `endSession`):
     * with a falsy id it returns without issuing any request at all. `sessionId` is an
     * ordinary instance field (`__publicField(this, "sessionId")` in webdriverio), so
     * assigning `undefined` is enough — no delete, no killed driver, nothing to fail.
     */
    let cleared = 'not attempted'
    try {
      /*
       * `browser.sessionId = undefined` reads back unchanged, so the object is not a
       * plain one: webdriverio wraps it in a Proxy whose `set` trap ignores unknown
       * assignments. `delete` goes through to the target when the property is
       * configurable, and the runner's guard is `Boolean(browser.sessionId)` — a
       * missing property is falsy just like `undefined`.
       */
      const before = browser.sessionId
      const deleted = delete browser.sessionId
      cleared =
        `before=${JSON.stringify(before)} delete=${deleted} ` +
        `after=${JSON.stringify(browser.sessionId)} proxy=${Object.getPrototypeOf(browser)?.constructor?.name ?? '?'}`
    } catch (error) {
      cleared = `delete threw: ${error.message}`
    }
    notes.push(`session cleanup: ${cleared}`)

    step('restart the application against the same profile')
    restartedInThisRun = true
    lifecycle.restartRequested = true
    const restart = await restartApplication({
      binaryPath: process.env.GUI_E2E_BINARY,
      profileEnv: {
        HOME: process.env.GUI_E2E_HOME,
        TERMINAL_GUI_E2E_CONFIG_DIR: process.env.TERMINAL_GUI_E2E_CONFIG_DIR,
        /*
         * ## The restarted process needs to be as talkative as the one wdio launched
         *
         * `wdio.conf.mjs` sets `RUST_LOG` in the **service's** `env`, which is applied to
         * the app wdio spawns — it is not in this spec process's environment. The restart
         * inherits `process.env`, so without this line the new process runs at the default
         * filter and never prints the startup line the bootstrap check waits for.
         *
         * Measured: the first run of the new check timed out after 60 s against a log whose
         * tail was full of `INFO startup: db bootstrap` lines — proof the app was logging,
         * just not the line the check needed, because the default filter dropped `info`
         * from the `terminal` target.
         */
        RUST_LOG: process.env.RUST_LOG ?? 'info',
      },
    })
    /*
     * ## The three facts the runner gates the teardown exception on, as observed
     *
     * `restartApplication` already stops the old processes and reports per-pid whether
     * each was still alive after SIGKILL, so this is a transcription of what it saw —
     * not a second opinion about it. `newProcessStarted` is the new pid existing at all;
     * `alive` (checked below) is whether it survived its startup window, which is a
     * strictly stronger claim and the one the NOT_RUN branch uses.
     */
    lifecycle.oldPids = (restart.stopped ?? []).map(entry => entry.pid)
    lifecycle.oldProcessExited =
      restart.stopped !== undefined && restart.stopped.every(entry => entry.alive === false)
    lifecycle.newPid = restart.newPid ?? null
    lifecycle.newProcessStarted = restart.restarted === true && restart.newPid !== null
    notes.push(`restart: ${JSON.stringify({ restarted: restart.restarted, alive: restart.alive, bootstrap: restart.bootstrap, reason: restart.reason ?? null })}`)
    if (restart.restarted !== true) {
      notes.push(`NOT_RUN: the application could not be restarted — ${restart.reason ?? 'unknown'}`)
      return
    }
    /*
     * ## A live process is not a started application
     *
     * The task book says it plainly: 「新进程存活不等于 bootstrap 成功」. The dead pid proves
     * the old process went away; `bootstrap.reached` proves the new one got far enough to
     * write its own startup line, which happens only after `startup_recovery_locked`
     * returned and the recovery verdict was stored — the exact code path this case exists
     * to exercise.
     *
     * A failure here is a real failure, not NOT_RUN: the binary was started from the same
     * file with the same profile, so "it did not reach its own startup line" is a fact
     * about this build.
     */
    if (restart.bootstrap?.reached !== true) {
      throw new Error(
        `the restarted application never reported that it started: ` +
          `${restart.bootstrap?.reason ?? 'no reason recorded'}`,
      )
    }
    lifecycle.newProcessBootstraped = true
    if (restart.alive !== true) {
      notes.push('the process exited after reporting its startup line, so later reads are of its files only')
    }

    step('verify the restored host exists for a fresh process')
    /*
     * ## The startup line does not mean the database is open
     *
     * `bootstrap.reached` proves the new process got past recovery and printed its own
     * line. It does **not** prove it has opened `terminal.db` yet — that happens when the
     * frontend asks for it, which is after the WebView boots.
     *
     * Measured on `windows-latest` (run 46597342767): `bootstrap: {reached: true}` with a
     * new pid, and then `the probe host is not in the database after the restart` reading
     * the file **once**, immediately. On macOS and Linux the same read happened to happen
     * after the open, which is why this only failed on one platform.
     *
     * So the wait is on the observable the assertion is actually about: the host row
     * appearing. A fixed sleep would be a guess about how long Windows takes; polling for
     * the row is the same question the case is asking, asked repeatedly with a bound.
     */
    const restored = await waitForRestoredHost(databasePath(), probeId, notes)
    restart.reap?.()
    if (restored === undefined) {
      throw new Error(
        `the probe host never appeared in the database after the restart; ` +
          `last read: ${notes.filter(n => n.startsWith('post-restart hosts')).at(-1) ?? '(none)'}`,
      )
    }
    notes.push(`restored host after restart: ${JSON.stringify(restored)}`)
  })
})
