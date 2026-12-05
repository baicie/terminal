// E2E-10 — SFTP must never move A's bytes to B.
//
// The single-host real-byte case proves the queue and Rust path. This case proves the
// binding: two real SSH sessions, two real fixture roots, an upload through A, a download
// from B, fast A/B/A switching, and a close of A that leaves B usable. Both server roots
// are read directly from Node, so the assertion is on the fixture filesystem rather than on
// the pane that the product itself rendered.

import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { browser, expect } from '@wdio/globals'
import { writeEvidence } from '../fixtures/evidence.mjs'
import {
  PRIMARY_ROOT_ENV,
  readServerFile,
  remoteRoot,
  SECONDARY_ROOT_ENV,
  seedFile,
  serverEntry,
} from '../fixtures/server-state.mjs'

const CASE = 'e2e-10-sftp-two-host'
export const EXPECTED_CASES = 1

const HASH = bytes => createHash('sha256').update(bytes).digest('hex')
const notes = []
const failures = []
const measured = {}
let workdir = null
let lastStep = null

const step = name => {
  lastStep = name
  notes.push(`step: ${name}`)
}

function payload(size, seed) {
  const buffer = Buffer.alloc(size)
  let state = 0x9e3779b9 ^ seed
  for (let index = 0; index < size; index += 1) {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    buffer[index] = state & 0xff
  }
  return buffer
}

async function remoteTabs() {
  return browser.execute(() =>
    Array.from(document.querySelectorAll('[role="tab"]'))
      .map((tab, index) => ({
        index,
        type: tab.getAttribute('data-tab-type'),
        selected: tab.getAttribute('aria-selected') === 'true',
        text: (tab.textContent ?? '').trim(),
      }))
      .filter(tab => tab.type === 'remote'),
  )
}

async function activateRemote(index) {
  const tabs = await browser.$$('[role="tab"]')
  const remotes = []
  for (const tab of tabs) {
    if ((await tab.getAttribute('data-tab-type')) === 'remote')
      remotes.push(tab)
  }
  if (!remotes[index]) throw new Error(`no remote tab at index ${index}`)
  await remotes[index].click()
  await browser.pause(700)
  if ((await remotes[index].getAttribute('aria-selected')) !== 'true') {
    throw new Error(`remote tab ${index} did not become active`)
  }
  return remotes[index]
}

async function connectHost(label) {
  await browser.execute(() => {
    window.history.pushState({}, '', '/hosts')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await browser.waitUntil(
    async () =>
      browser.execute(
        wanted =>
          Array.from(document.querySelectorAll('button.card-interactive')).some(button =>
            (button.textContent ?? '').includes(wanted),
          ),
        label,
      ),
    {
      timeout: 20_000,
      interval: 250,
      timeoutMsg: `the ${label} card never appeared`,
    },
  )
  const clicked = await browser.execute(wanted => {
    const card = Array.from(
      document.querySelectorAll('button.card-interactive'),
    ).find(button => (button.textContent ?? '').includes(wanted))
    if (!(card instanceof HTMLElement)) return false
    card.click()
    return true
  }, label)
  if (!clicked) throw new Error(`the ${label} card could not be clicked`)
  // W2: the card opens a read-only preview; Connect is the explicit action inside it.
  await browser.waitUntil(
    async () =>
      browser.execute(() => {
        const connect = document.querySelector('[data-testid="host-details-connect"]')
        if (!(connect instanceof HTMLElement)) return false
        connect.click()
        return true
      }),
    {
      timeout: 10_000,
      interval: 100,
      timeoutMsg: `the ${label} preview never exposed its Connect action`,
    },
  )
}

async function waitConnectedRemoteCount(count) {
  await browser.waitUntil(async () => (await remoteTabs()).length >= count, {
    timeout: 90_000,
    interval: 300,
    timeoutMsg: `fewer than ${count} remote sessions connected`,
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
      interval: 300,
      timeoutMsg: 'the active remote session never connected',
    },
  )
  await browser.pause(1_000)
}

async function openDock() {
  await browser.execute(() => {
    const rail = document.querySelector('[data-testid="rail-sftp"]')
    if (rail && rail.getAttribute('aria-pressed') !== 'true') rail.click()
  })
  await browser.pause(800)
}

async function ensureBoundHost(label) {
  await openDock()
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const state = await browser.execute(() => ({
      bound:
        document
          .querySelector('[data-testid="sftp-bound-host"]')
          ?.textContent?.trim() ?? '',
      follow:
        document.querySelector(
          '[data-testid="sftp-follow-active-tab"]',
        ) instanceof HTMLElement,
      connected:
        document.querySelector('[data-testid="tab-connection-connected"]') !==
        null,
      rows: document.querySelectorAll('[data-testid="file-row"]').length,
    }))
    if (state.bound.includes(label) && state.connected && state.rows > 0) {
      return state
    }
    if (state.follow) {
      await browser.execute(() => {
        const follow = document.querySelector(
          '[data-testid="sftp-follow-active-tab"]',
        )
        if (follow instanceof HTMLElement) follow.click()
      })
    }
    await browser.pause(300)
  }
  throw new Error(`the SFTP dock never bound ${label}`)
}

async function transferRows() {
  return browser.execute(() => {
    const panel = document.querySelector('[data-testid="transfer-panel"]')
    return {
      panelPresent: Boolean(panel),
      text: (panel?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 400),
    }
  })
}

async function waitForTransfer(name, timeout = 120_000) {
  return browser
    .waitUntil(
      async () => {
        const state = await browser.execute(target => {
          const rows = Array.from(
            document.querySelectorAll('[data-testid="transfer-row"]'),
          )
          const row = rows.find(candidate =>
            (candidate.textContent ?? '').includes(target),
          )
          if (!row) return { found: false }
          const terminal = row.getAttribute('data-transfer-status')
          const text = row.textContent ?? ''
          return {
            found: true,
            done: terminal === 'done',
            failed:
              terminal === 'error' ||
              text.includes('failed') ||
              text.includes('失败'),
          }
        }, name)
        return state.found && (state.done || state.failed)
      },
      { timeout, interval: 500, timeoutMsg: `transfer ${name} never settled` },
    )
    .then(() => true)
    .catch(() => false)
}

async function uploadFile(localPath, remoteName) {
  await browser.execute(target => {
    globalThis.__terminalE2EFilePicker = { upload: [target] }
  }, localPath)
  const clicked = await browser.execute(() => {
    const button = document.querySelector('[data-testid="sftp-upload"]')
    if (!(button instanceof HTMLElement)) return false
    button.click()
    return true
  })
  if (!clicked) throw new Error('the upload control is not reachable')
  if (!(await waitForTransfer(remoteName))) {
    throw new Error(
      `the upload ${remoteName} never settled: ${JSON.stringify(await transferRows())}`,
    )
  }
}

async function seedAndDownload(remoteName, contents, destination, envName) {
  seedFile(remoteName, contents, envName)
  await browser.execute(() => {
    const refresh = document.querySelector(
      '[data-testid="sftp-remote-refresh"]',
    )
    if (refresh instanceof HTMLElement) refresh.click()
  })
  await browser.waitUntil(
    async () =>
      browser.execute(
        wanted =>
          Array.from(
            document.querySelectorAll('[data-testid="file-row"]'),
          ).some(row => (row.textContent ?? '').includes(wanted)),
        remoteName,
      ),
    {
      timeout: 20_000,
      interval: 400,
      timeoutMsg: `the seeded ${remoteName} never listed`,
    },
  )
  await browser.execute(target => {
    globalThis.__terminalE2EFilePicker = { download: target }
  }, destination)
  await browser.execute(() => {
    for (const button of document.querySelectorAll(
      '[data-testid="file-row-actions"]',
    )) {
      button.classList.remove('opacity-0')
    }
  })
  const rows = await browser.$$('[data-testid="file-row"]')
  let trigger = null
  for (const row of rows) {
    if ((await row.getText()).includes(remoteName)) {
      trigger = await row.$('[data-testid="file-row-actions"]')
      break
    }
  }
  if (!trigger) throw new Error(`the ${remoteName} row has no actions trigger`)
  await trigger.scrollIntoView().catch(() => undefined)
  // Trusted element click first; coordinates from getLocation can land on a neighbour
  // after the dock's horizontal layout settles on Linux.
  await trigger.click().catch(() => undefined)
  await browser.pause(400)
  let item = await browser.$('[data-testid="file-row-download"]')
  if (!(await item.isExisting())) {
    const box = await trigger.getLocation()
    const size = await trigger.getSize()
    await browser.performActions([
      {
        type: 'pointer',
        id: 'sftp-row-menu',
        parameters: { pointerType: 'mouse' },
        actions: [
          {
            type: 'pointerMove',
            duration: 0,
            origin: 'viewport',
            x: Math.round(box.x + size.width / 2),
            y: Math.round(box.y + size.height / 2),
          },
          { type: 'pointerDown', button: 0 },
          { type: 'pointerUp', button: 0 },
        ],
      },
    ])
    await browser.releaseActions()
    await browser.pause(500)
    item = await browser.$('[data-testid="file-row-download"]')
  }
  if (!(await item.isExisting())) {
    const hit = await browser.execute(() => ({
      triggers: document.querySelectorAll('[data-testid="file-row-actions"]').length,
      rows: document.querySelectorAll('[data-testid="file-row"]').length,
      menus: document.querySelectorAll('[role="menu"]').length,
    }))
    throw new Error(`the download action never mounted: ${JSON.stringify(hit)}`)
  }
  await item.click()
  if (!(await waitForTransfer(remoteName))) {
    throw new Error(
      `the download ${remoteName} never settled: ${JSON.stringify(await transferRows())}`,
    )
  }
  await browser.waitUntil(async () => existsSync(destination), {
    timeout: 20_000,
    interval: 250,
    timeoutMsg: 'the downloaded file never appeared',
  })
  return readFileSync(destination)
}

describe('E2E-10 — two real SFTP hosts stay isolated', () => {
  before(() => {
    workdir = mkdtempSync(path.join(os.tmpdir(), 'e2e-10-'))
  })

  after(() => {
    if (workdir) rmSync(workdir, { recursive: true, force: true })
  })

  afterEach(function () {
    if (this.currentTest?.state !== 'failed') return
    const error = this.currentTest.err
    failures.push({
      title: this.currentTest.title,
      error: `${error?.message ?? String(error ?? 'no error text')}${
        lastStep ? ` (during: ${lastStep})` : ''
      }`,
    })
  })

  after(async () => {
    await writeEvidence(CASE, {
      ...(failures.length ? { error: JSON.stringify(failures) } : {}),
      verdict: failures.length ? 'FAIL' : 'PASS',
      extra: { failures, notes, measurements: measured },
    })
  })

  it('uploads to A, downloads from B, survives tab switches and closes A without B', async () => {
    step('check both fixture roots')
    if (
      !process.env.GUI_E2E_SSH_PORT ||
      !process.env.GUI_E2E_SSH_PORT_2 ||
      !remoteRoot(PRIMARY_ROOT_ENV) ||
      !remoteRoot(SECONDARY_ROOT_ENV)
    ) {
      throw new Error('both SSH fixtures and their roots are required')
    }
    if (
      !(await browser.execute(
        () => globalThis.__terminalE2EFilePickerBranch ?? null,
      ))
    ) {
      throw new Error('the E2E file-picker branch is absent from this build')
    }

    step('connect A')
    await connectHost('E2E Local')
    await waitConnectedRemoteCount(1)
    await activateRemote(0)
    await ensureBoundHost('E2E Local')

    step('upload a unique file through A')
    const aContents = payload(768 * 1024, 11)
    const aName = `e2e-10-a-${Date.now()}.bin`
    const aLocal = path.join(workdir, aName)
    writeFileSync(aLocal, aContents)
    await uploadFile(aLocal, aName)
    const aServer = readServerFile(aName, PRIMARY_ROOT_ENV)
    if (!aServer)
      throw new Error('A never wrote the uploaded file to its own root')
    measured.uploadA = {
      sha256: HASH(aServer),
      expected: HASH(aContents),
      onB: Boolean(serverEntry(aName, SECONDARY_ROOT_ENV)),
    }
    expect(measured.uploadA.sha256).toBe(measured.uploadA.expected)
    expect(measured.uploadA.onB).toBe(false)

    step('connect B')
    await connectHost('E2E Second')
    await waitConnectedRemoteCount(2)
    await activateRemote(1)
    await ensureBoundHost('E2E Second')

    step('download a known file from B')
    const bContents = payload(512 * 1024, 22)
    const bName = `e2e-10-b-${Date.now()}.bin`
    const bDestination = path.join(workdir, bName)
    const bWritten = await seedAndDownload(
      bName,
      bContents,
      bDestination,
      SECONDARY_ROOT_ENV,
    )
    measured.downloadB = { sha256: HASH(bWritten), expected: HASH(bContents) }
    expect(measured.downloadB.sha256).toBe(measured.downloadB.expected)

    step('switch A/B/A without rebinding the dock to the wrong host')
    await activateRemote(1)
    await ensureBoundHost('E2E Second')
    await activateRemote(0)
    await ensureBoundHost('E2E Local')
    await activateRemote(1)
    await ensureBoundHost('E2E Second')
    measured.leakedAFileIntoB = Boolean(serverEntry(aName, SECONDARY_ROOT_ENV))
    expect(measured.leakedAFileIntoB).toBe(false)

    step('close A and prove B remains connected and usable')
    await activateRemote(0)
    /*
     * The close button is a sibling of the tab, not a child: the tab is `role="tab"` and
     * the button is inside the item wrapper. Mark the first remote tab's own button so the
     * click cannot land on B's close control.
     */
    const marked = await browser.execute(() => {
      const remote = Array.from(document.querySelectorAll('[role="tab"]')).find(
        tab => tab.getAttribute('data-tab-type') === 'remote',
      )
      const wrapper = remote?.parentElement
      const close = wrapper?.querySelector('[data-testid="tab-close"]')
      if (!(close instanceof HTMLElement)) return false
      close.setAttribute('data-e2e10-close-a', '1')
      return true
    })
    if (!marked) throw new Error('A has no tab close control beside its tab')
    await browser.$('[data-e2e10-close-a="1"]').click()
    await browser.waitUntil(async () => (await remoteTabs()).length === 1, {
      timeout: 20_000,
      interval: 300,
      timeoutMsg: 'closing A did not leave exactly one remote tab',
    })
    await activateRemote(0)
    const afterClose = await ensureBoundHost('E2E Second')
    measured.afterClosingA = afterClose
    expect(afterClose.connected).toBe(true)
    const listing = await browser.execute(() =>
      Array.from(document.querySelectorAll('[data-testid="file-row"]')).map(
        row => (row.textContent ?? '').trim().slice(0, 80),
      ),
    )
    measured.afterClosingAListing = listing
    expect(listing.some(row => row.includes(bName))).toBe(true)
  })
})
