// E2E-04 — the three Context Dock occupants in a real Tauri WebView.
//
// ## What this answers that jsdom cannot
//
// The Snippet / AI / Inspector docks each have component tests. What those cannot
// show, and what `SNIPPET_DOCK_REAL_GUI`, `AI_DOCK_REAL_GUI`, `INSPECTOR_REAL_GUI`
// and `INSPECTOR_REAL_GUI` were marked NOT_RUN for:
//
//   * does opening one of them really replace the other, in the one right-hand column
//     the design specifies — or do two render side by side?
//   * does closing the dock leave the PTY alive, or does the session go with it?
//   * does an occupant open through the command palette rather than only from a
//     store write a test made? (The palette is triggered by the same window event a
//     keyboard shortcut dispatches, then its row is clicked. That is one step above a
//     store write — it exercises the action handler and the render — but it is not a
//     real key or pointer event, and this spec does not claim to be one.)
//   * does the Inspector, with no SSH session, say why instead of showing zeros?
//
// ## The two rules from the design this is really testing
//
// `UX-1`: "关闭 Dock 不得关闭 PTY 或截断正在进行的传输" — closing a dock is a
// presentation change. A spec that only checks the panel appeared and disappeared
// would pass even if closing it tore down the terminal behind it, so the tab's
// session marker is read *before and after* every close.
//
// `UX-1`: one occupant at a time — the right column is a single slot. Two panels at
// once is the defect the union in `right-panel-state.ts` exists to prevent, and the
// only place it can be observed is a real layout.
//
// ## What it does NOT prove
//
// Every case runs without a live SSH session or a model endpoint. So: the Inspector
// shows its "no session" state rather than real metrics, and the AI dock shows "no
// profile" or "nothing selected" rather than a streamed answer. Those are recorded as
// NOT_RUN with the reason, never asserted as passes.

import { browser } from '@wdio/globals'
import { execFileSync } from 'node:child_process'
import { writeEvidence } from '../fixtures/evidence.mjs'

const CASE = 'e2e-04'
/*
 * How many cases this spec has, declared so the runner can tell a whole run from
 * a prefix. Measured from the wdio report of a run where every case executed,
 * not counted by hand: a spec that drops a case has to drop this number in the
 * same commit, which is the point.
 */
export const EXPECTED_CASES = 6

/** The occupants, in the order the cases drive them. */
/**
 * The occupants, with the palette titles they actually render.
 *
 * The titles are literals from `locales/en/cmdPalette.ts`, not derived from the action
 * ids. The first version derived them (`open-ai-dock` → "ai dock") and matched with
 * `includes`, which selected the snippet row for every action — the assertion then
 * read "expected the ai occupant, the panel reports snippets" and blamed the product
 * for a spec that could not tell two rows apart.
 */
/**
 * Whether an occupant MUST open in this environment.
 *
 * The first version treated every occupant as optional: if the panel did not appear
 * it pushed a `NOT_RUN` note and moved on. That is how Linux shipped a green GUI job
 * while the snippet dock never opened at all — the one thing this spec exists to
 * catch had a path that could not fail.
 *
 * - `REQUIRED`  — must open here. Failure to open is a FAIL.
 * - `OPTIONAL`  — opens only when a precondition holds (a compiled-in feature, a
 *                 configured profile). Absence is recorded, not failed.
 * - `UNAVAILABLE` — cannot be exercised in this environment at all.
 *
 * All three occupants are REQUIRED: opening a dock needs no network, no model and no
 * SSH session. The AI dock renders a "no profile" state rather than refusing to mount,
 * which is exactly what the design specifies, and the Inspector renders its no-session
 * state. If any of them cannot mount on a platform, that is a product defect.
 */
const OCCUPANTS = [
  {
    action: 'open-snippet-dock',
    title: 'Open the snippet dock',
    label: 'snippets',
    need: 'REQUIRED',
  },
  {
    action: 'open-ai-dock',
    title: 'Open the AI assistant',
    label: 'ai',
    need: 'REQUIRED',
  },
  {
    action: 'open-inspector',
    title: 'Inspect the server',
    label: 'inspector',
    need: 'REQUIRED',
  },
]

/**
 * What the right column and the terminal layer currently look like.
 *
 * `panel` is the dock's own `data-panel` attribute — the occupant value, not a CSS
 * guess. `tabSession` is the tab strip's connection marker, which is what tells a
 * "the dock closed" from a "the session died with it".
 */
async function readState() {
  return browser.execute(() => {
    const panel = document.querySelector('[data-testid="right-panel"]')
    const rect = element => {
      if (!element) return null
      const box = element.getBoundingClientRect()
      return {
        width: box.width,
        height: box.height,
        left: box.left,
        right: box.right,
      }
    }
    const tabs = Array.from(document.querySelectorAll('[role="tab"]'))
    return {
      panelExists: panel !== null,
      occupant: panel?.getAttribute('data-panel') ?? null,
      panel: rect(panel),
      // Every dock body that might be mounted. Counting these is how "two occupants"
      // becomes visible: `data-panel` would only report one of them.
      docksPresent: {
        snippets:
          document.querySelector('[data-testid="snippet-dock"]') !== null,
        ai: document.querySelector('[data-testid="ai-dock"]') !== null,
        inspector:
          document.querySelector('[data-testid="server-inspector"]') !== null,
      },
      // The terminal canvas. If closing a dock tore the session down, this element
      // would go away or lose its terminal.
      terminalCanvas: document.querySelector('[data-terminal-canvas]') !== null,
      terminalMounted: document.querySelector('.xterm') !== null,
      tabs: tabs.map(tab => ({
        label: tab.getAttribute('aria-label'),
        selected: tab.getAttribute('aria-selected') === 'true',
        text: (tab.textContent ?? '').trim(),
      })),
      tabCount: tabs.length,
    }
  })
}

/** Navigate with the History API — `createBrowserRouter` ignores hash changes. */
/**
 * Connect the host the launcher seeded, and leave its tab active.
 *
 * The same two steps e2e-03 needed: the card only exists once the Hosts route has read
 * SQLite, and connecting opens a second tab that the panel then has to be reading.
 */
async function connectSeededHost() {
  await browser.$('[data-testid="rail-hosts"]').click()
  const found = await browser
    .waitUntil(
      async () =>
        browser.execute(() =>
          Array.from(document.querySelectorAll('button.card-interactive')).some(
            button => (button.textContent ?? '').includes('E2E Local'),
          ),
        ),
      {
        timeout: 20_000,
        interval: 250,
        timeoutMsg: 'seeded host card never appeared',
      },
    )
    .catch(() => false)
  if (!found) return false

  const clicked = await browser.execute(() => {
    const card = Array.from(
      document.querySelectorAll('button.card-interactive'),
    ).find(button => (button.textContent ?? '').includes('E2E Local'))
    if (!card) return false
    card.click()
    return true
  })
  if (!clicked) return false

  // W2: the card click previews. Connect is the explicit action in the sheet.
  await browser.waitUntil(
    async () =>
      browser.execute(() => {
        const connect = document.querySelector(
          '[data-testid="host-details-connect"]',
        )
        if (!connect) return false
        connect.click()
        return true
      }),
    {
      timeout: 10_000,
      interval: 100,
      timeoutMsg: 'the seeded host preview never exposed its Connect action',
    },
  )
  // A second tab is the connection landing: the restored local tab is already one.
  await browser
    .waitUntil(
      async () =>
        browser.execute(
          () => document.querySelectorAll('[data-testid^="tab-"]').length >= 2,
        ),
      {
        timeout: 45_000,
        interval: 300,
        timeoutMsg: 'the SSH host never connected',
      },
    )
    .catch(() => undefined)
  await browser.pause(2_000)
  return true
}

/**
 * Type a unique marker into the visible terminal and read the shell's echo back.
 *
 * The probe uses xterm's own paste path, so this is the same input route a keystroke
 * takes. It returns the last buffer tail on failure, which is what tells "the prompt
 * moved" apart from "nothing was typed".
 */
async function echoInActiveTerminal(marker) {
  const focused = await browser.execute(
    () => globalThis.__terminalGuiE2E?.focusActiveTerminal?.() ?? false,
  )
  if (!focused) return { ok: false, reason: 'no active terminal probe' }
  const typed = await browser.execute(
    value =>
      globalThis.__terminalGuiE2E?.typeIntoActiveTerminal?.(
        `echo ${value}\r`,
      ) ?? false,
    marker,
  )
  if (!typed) return { ok: false, reason: 'terminal is not writable' }
  let tail = ''
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    tail =
      (await browser.execute(
        () => globalThis.__terminalGuiE2E?.readActiveTerminalTail?.() ?? '',
      )) ?? ''
    if (tail.includes(marker)) return { ok: true, marker, tail }
    await browser.pause(200)
  }
  return {
    ok: false,
    reason: 'marker never appeared in the terminal buffer',
    tail,
  }
}

async function goTo(path) {
  await browser.execute(target => {
    window.history.pushState({}, '', target)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, path)
  await browser.pause(500)
}

/**
 * Run a command-palette action.
 *
 * The panel is driven the way a user drives it. Setting the store directly would
 * make the case a tautology: it would prove the store works, which its unit test
 * already says, and not that there is a reachable gesture.
 *
 * The palette listens for a `shortcut:command-palette` window event
 * (`use-global-shortcuts.ts`). Dispatching that is what a keyboard shortcut does
 * after its own translation layer, so it exercises the same path without depending
 * on which accelerator this platform bound.
 */
async function runPaletteAction(title) {
  await browser.execute(() => {
    window.dispatchEvent(new CustomEvent('shortcut:command-palette'))
  })

  /*
   * Wait for the palette to have *rows*, then for the row we want.
   *
   * The first version slept 400 ms and read the list once. On Linux that read the
   * palette before its first results had been computed and got `labels: []` — an
   * empty list, not a missing entry — which the case then recorded as NOT_RUN. The
   * next two actions in the same run worked, so it was a first-open timing problem,
   * not a missing command.
   *
   * A longer fixed sleep would hide the same race again on a slower runner. This
   * polls a *condition* (the row we asked for exists) with a bounded deadline, so a
   * palette that genuinely lacks the command still fails quickly and loudly.
   */
  const deadline = 10_000
  const started = Date.now()
  let last = { clicked: false, labels: [], waitedMs: 0 }
  while (Date.now() - started < deadline) {
    last = await browser.execute(wanted => {
      // Palette rows are `role="option"` buttons; there is no `data-value` to match on
      // (`command-palette-result.tsx:27-35`). The title is compared exactly — a
      // substring match is what crossed two entries on the first attempt.
      const rows = Array.from(document.querySelectorAll('[role="option"]'))
      const labels = rows.map(row =>
        (
          row.querySelector('div > div')?.textContent ??
          row.textContent ??
          ''
        ).trim(),
      )
      const index = labels.findIndex(label => label === wanted)
      if (index < 0) return { clicked: false, labels }
      rows[index].click()
      return { clicked: true, label: labels[index] }
    }, title)
    if (last.clicked) break
    await browser.pause(100)
  }
  last.waitedMs = Date.now() - started
  await browser.pause(600)
  return last
}

describe('Context Dock occupants — real WebView', () => {
  const notes = []
  const measurements = {}
  const failures = []

  /*
   * Failures are recorded by `check()` below, at the throw site.
   *
   * Mocha's `currentTest` here carries `state: "failed"` but `err` is `undefined` —
   * measured with a deliberately broken spec, whose recorded evidence came out as the
   * placeholder `(no error text for "...")`. The mechanism that was supposed to
   * capture the reason did not have access to it. Rather than guess at another
   * undocumented field, every assertion in this spec goes through `check()`, which
   * records the message where it is still in hand.
   */

  /** Assert, and record the reason before rethrowing so the evidence keeps it. */
  function check(condition, message) {
    if (!condition) {
      failures.push({ title: currentCase, error: message })
      throw new Error(message)
    }
  }

  /** The case currently executing, for the failure record. */
  let currentCase = 'unknown case'
  beforeEach(function () {
    currentCase = this?.currentTest?.title ?? 'unknown case'
  })

  /*
   * The backstop `check()` cannot provide.
   *
   * `check()` records the reason for every assertion this spec makes, but a case can
   * also fail without reaching one: a `waitUntil` that times out, a WebDriver error, an
   * exception in a helper. Those never pass through `check()`, and without this hook the
   * verdict would be computed from `failures` alone and could report PASS over them —
   * the exact false-PASS shape `scripts/gui-evidence-integrity.test.mjs` was written for.
   *
   * `currentTest.err` is undefined in this runner (measured), so the message may be
   * missing; the *fact* of the failure is what matters here, and `check()` supplies the
   * text wherever it can.
   */
  afterEach(function () {
    if (this?.currentTest?.state !== 'failed') return
    const title = this.currentTest.title ?? currentCase
    if (failures.some(entry => entry.title === title)) return
    const err = this.currentTest.err
    failures.push({
      title,
      error:
        (typeof err === 'string' ? err : err?.message) ??
        `case failed without reaching an assertion (${title})`,
    })
  })

  before(async () => {
    await browser
      .$('[data-testid="activity-rail"]')
      .waitForExist({ timeout: 20_000 })
    await browser.setWindowSize(1440, 900)
    await browser.pause(300)
    /*
     * Connect the seeded host, so the inspector has a backend session to probe.
     *
     * `real-inspector-metrics` was NOT_RUN for four rounds because this spec never
     * opened an SSH session — the panel could only ever show its no-session state. The
     * fixture, the per-spec profile and the host row already exist; what was missing
     * was this spec using them.
     */
    if (process.env.GUI_E2E_SSH_PORT) {
      await connectSeededHost()
    }
    // The docks live on the terminal route; the app may have booted onto it already.
    const state = await readState()
    if (!state.terminalCanvas) {
      await goTo('/terminal')
      await browser.pause(800)
    }
    measurements.before = await readState()
  })

  it('each occupant opens through the command palette and fills the same column', async () => {
    for (const occupant of OCCUPANTS) {
      const opened = await runPaletteAction(occupant.title)
      notes.push(`${occupant.action}: ${JSON.stringify(opened)}`)

      const state = await readState()
      measurements[occupant.label] = state

      if (!state.panelExists) {
        // A REQUIRED occupant that does not open is a failure, not a note.
        //
        // This branch used to record NOT_RUN and continue, which is how the Linux job
        // stayed green while the snippet dock never mounted. The palette result is
        // included because "the command was not found" and "the command ran but the
        // panel did not render" are different defects with different owners.
        if (occupant.need === 'REQUIRED') {
          check(
            false,
            `${occupant.label} is REQUIRED but did not open: ` +
              `${JSON.stringify(opened)}`,
          )
        }
        notes.push(
          `${occupant.label} UNAVAILABLE: the dock did not open (palette reported ${JSON.stringify(opened)})`,
        )
        continue
      }
      if (state.occupant !== occupant.label) {
        check(
          false,
          `expected the ${occupant.label} occupant, the panel reports ${state.occupant}`,
        )
      }
      notes.push(
        `${occupant.label}: panel ${state.panel?.width}px wide, occupant ${state.occupant}`,
      )
    }
  })

  it('never shows two occupants at once', async () => {
    // The single-slot rule, observed where it can actually break: in the layout.
    // `right-panel-state.ts` has a source-level guard against a second boolean; this
    // is the runtime half of the same claim.
    let worst = { label: null, present: null }
    for (const occupant of OCCUPANTS) {
      await runPaletteAction(occupant.title)
      const state = await readState()
      const present = Object.entries(state.docksPresent)
        .filter(([, isPresent]) => isPresent)
        .map(([name]) => name)
      if (present.length > 1) {
        worst = { label: occupant.label, present }
        break
      }
      notes.push(
        `${occupant.label}: docks present = ${JSON.stringify(present)}`,
      )
    }
    if (worst.present) {
      check(
        false,
        `two docks rendered at once after opening ${worst.label}: ${JSON.stringify(worst.present)}`,
      )
    }
  })

  it('closing the dock does not close the session', async () => {
    // The design's rule, stated as an assertion rather than as prose: closing a dock
    // is a presentation change. `data-terminal-canvas` and the xterm node are read
    // before and after, and the tab strip's selected tab must survive.
    const before = await readState()
    if (!before.panelExists) {
      notes.push('close-survival case NOT_RUN: no dock was open')
      return
    }
    if (!before.terminalMounted) {
      notes.push(
        'close-survival case NOT_RUN: no terminal is mounted in this profile',
      )
      return
    }
    const stamp = Date.now()
    const beforeEcho = await echoInActiveTerminal(`W1_BEFORE_${stamp}`)
    if (!beforeEcho.ok) {
      notes.push(`before-close echo NOT_RUN: ${JSON.stringify(beforeEcho)}`)
    }

    const closed = await browser.execute(() => {
      const button = document.querySelector('[data-testid="right-panel-close"]')
      if (button) {
        button.click()
        return 'overlay close button'
      }
      // A column dock has no overlay close button; the rail toggle is what closes it.
      const rail = document.querySelector('[data-testid="rail-sftp"]')
      if (rail && rail.getAttribute('aria-pressed') === 'true') {
        rail.click()
        return 'rail toggle'
      }
      return null
    })
    await browser.pause(400)
    const afterEcho = await echoInActiveTerminal(`W1_AFTER_${stamp}`)
    const after = await readState()
    measurements.closeSurvival = {
      before,
      after,
      closed,
      beforeEcho,
      afterEcho,
    }

    notes.push(`closed via ${closed}`)
    if (!after.terminalCanvas) {
      check(false, 'closing the dock removed the terminal canvas')
    }
    if (!after.terminalMounted) {
      check(false, 'closing the dock unmounted the terminal')
    }
    if (after.tabCount < before.tabCount) {
      check(
        false,
        `closing the dock closed a tab: ${before.tabCount} → ${after.tabCount}`,
      )
    }
    if (beforeEcho.ok && !afterEcho.ok) {
      check(
        false,
        `the shell stopped echoing after the dock closed: ${JSON.stringify(afterEcho)}`,
      )
    }
    if (afterEcho.ok) {
      notes.push(
        `PTY echo survived close: ${beforeEcho.marker} → ${afterEcho.marker}`,
      )
    }
  })

  it('the inspector reads real metrics from the connected host, or says why not', async () => {
    // "No SSH session" must not look like "everything is 0%": the panel's own state is
    // read, and when a session exists a Refresh must produce real values.
    const opened = await runPaletteAction('Inspect the server')
    const state = await readState()
    if (!state.panelExists || state.occupant !== 'inspector') {
      // REQUIRED: opening the inspector needs no SSH session — it has a designed
      // no-session state that this very case asserts below. Failing to mount it is a
      // product defect, and the previous NOT_RUN path hid it.
      check(
        false,
        `the inspector is REQUIRED but did not open: ${JSON.stringify(opened)} ` +
          `(panelExists=${state.panelExists}, occupant=${state.occupant})`,
      )
    }

    /*
     * Press Refresh the way a user does.
     *
     * The panel probes on open, but the probe needs the active tab's backend session id,
     * and that is only known once the connection has registered it. A real click also
     * covers the wiring the component tests cannot: button → probe → state.
     */
    const refreshed = await browser.executeAsync(async done => {
      const root = document.querySelector('[data-testid="server-inspector"]')
      const button = Array.from(root?.querySelectorAll('button') ?? []).find(
        candidate => /refresh/i.test(candidate.textContent ?? ''),
      )
      if (!button) {
        done({ ok: false, reason: 'no refresh button' })
        return
      }
      button.click()
      // Wait for the panel to settle into one of its three terminal states.
      for (let attempt = 0; attempt < 60; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 250))
        const metrics = document.querySelectorAll(
          '[data-testid="server-inspector"] [data-metric]',
        )
        if (metrics.length > 0) {
          done({ ok: true, metrics: metrics.length, state: 'metrics' })
          return
        }
        if (document.querySelector('[data-testid="inspector-error"]')) {
          done({ ok: true, state: 'error' })
          return
        }
        if (document.querySelector('[data-testid="inspector-no-session"]')) {
          done({ ok: true, state: 'no-session' })
          return
        }
      }
      done({ ok: false, state: 'timed out' })
    })
    measurements.inspectorRefresh = refreshed
    notes.push(`inspector refresh: ${JSON.stringify(refreshed)}`)
    if (process.env.GUI_E2E_SSH_PORT && refreshed.state === 'no-session') {
      // A connected host must not read as "no session": that is the panel ignoring a
      // live connection, which is the defect this case exists to catch.
      check(
        false,
        `the inspector reports no session while an SSH tab is connected: ${JSON.stringify(refreshed)}`,
      )
    }

    const inspector = await browser.execute(() => {
      const root = document.querySelector('[data-testid="server-inspector"]')
      if (!root) return null
      return {
        text: (root.textContent ?? '').replace(/\s+/g, ' ').trim(),
        hasError:
          document.querySelector('[data-testid="inspector-error"]') !== null,
        hasRunning:
          document.querySelector('[data-testid="inspector-running"]') !== null,
        hasNoSession:
          document.querySelector('[data-testid="inspector-no-session"]') !==
          null,
        hasMetrics:
          document.querySelector(
            '[data-testid="server-inspector"] [data-metric]',
          ) !== null,
        // A percentage with no host behind it would be the failure this guards.
        percentages: (root.textContent ?? '').match(/\d+\s*%/g) ?? [],
      }
    })
    measurements.inspector = inspector
    if (!inspector) {
      check(false, 'the inspector occupant rendered no body')
    }
    notes.push(`inspector text: ${JSON.stringify(inspector.text)}`)

    /*
     * Independent read of the same fixture server.
     *
     * The product's panel is allowed to say "N/A" for a metric this platform cannot
     * read, but a value it does print must match the server's own output. Two values
     * are compared here because both are stable within a run: the kernel name and the
     * boot-time uptime (minutes-level tolerance). The SSH call uses the fixture's own
     * key and the system binary, so it shares no code with the inspector probe.
     */
    const sshPort = process.env.GUI_E2E_SSH_PORT
    const sshKey = process.env.GUI_E2E_SSH_KEY
    const sshUser = process.env.GUI_E2E_SSH_USER
    if (sshPort && sshKey && sshUser) {
      const run = command =>
        execFileSync(
          'ssh',
          [
            '-i',
            sshKey,
            '-p',
            sshPort,
            '-o',
            'BatchMode=yes',
            '-o',
            'StrictHostKeyChecking=no',
            '-o',
            'UserKnownHostsFile=/dev/null',
            '-o',
            'ConnectTimeout=10',
            `${sshUser}@127.0.0.1`,
            command,
          ],
          { encoding: 'utf8', timeout: 20_000 },
        ).trim()
      const tryRun = command => {
        try {
          return run(command)
        } catch {
          return null
        }
      }
      /*
       * The oracle follows the remote OS, not the WebView host.
       *
       * The fixture used to run macOS `sysctl` on every runner. On Linux that command
       * is absent, and on Windows OpenSSH it is not recognised at all — so the
       * independent read failed before comparing anything, and the product was blamed
       * for a harness command it never runs. The product probe already dispatches per
       * platform (`src-tauri/src/inspector.rs`); this is the same rule on the test side.
       */
      let kernel = tryRun('uname -s')
      if (!kernel) {
        const version = tryRun('cmd /c ver')
        kernel = version && /windows/i.test(version) ? 'Windows' : version
      }
      const uptimeMinutesFor = name => {
        if (!name) return null
        try {
          if (/darwin/i.test(name)) {
            const boot = Number(
              run(
                "sysctl -n kern.boottime | sed 's/[^0-9]*sec = \\([0-9]*\\).*/\\1/'",
              ),
            )
            return Number.isFinite(boot) && boot > 0
              ? Math.floor((Date.now() / 1000 - boot) / 60)
              : null
          }
          if (/linux/i.test(name)) {
            const seconds = Number(run('cut -d. -f1 /proc/uptime'))
            return Number.isFinite(seconds) ? Math.floor(seconds / 60) : null
          }
          if (/windows|mingw|msys|cygwin/i.test(name)) {
            const minutes = Number(
              run(
                'powershell -NoProfile -NonInteractive -Command ' +
                  '"[int]((Get-Date) - (Get-CimInstance Win32_OperatingSystem).LastBootUpTime).TotalMinutes"',
              ),
            )
            return Number.isFinite(minutes) ? minutes : null
          }
        } catch {
          return null
        }
        return null
      }
      const uptimeMinutes = uptimeMinutesFor(kernel)
      /*
       * The product prints the remote OS caption it probed, not necessarily the same
       * string `uname` returned. OpenSSH on Windows usually starts under MSYS, so the
       * independent read says `MSYS_NT-10.0` while the panel correctly shows
       * `Microsoft Windows Server 2025`. Compare the platform family; the numeric
       * uptime comparison below stays exact.
       */
      const platformFamily = name => {
        if (!name) return null
        if (/darwin/i.test(name)) return 'darwin'
        if (/linux/i.test(name)) return 'linux'
        if (/windows|msys|mingw|cygwin|nt-/i.test(name)) return 'windows'
        return null
      }
      const family = platformFamily(kernel)
      const independent = {
        kernel: kernel ?? 'unknown',
        platformFamily: family,
        uptimeMinutes,
      }
      // The panel renders uptime as `1d 0h`, `15h 48m`, or `0m` depending on age.
      // Parsing only `h m` read `1d 0h` as zero minutes and produced a false failure.
      const uptimeMatch = inspector.text.match(
        /(\d+)\s*d\s*(\d+)\s*h|(\d+)\s*h\s*(\d+)\s*m|(\d+)\s*m/,
      )
      const panelMinutes = uptimeMatch
        ? uptimeMatch[1] !== undefined
          ? Number(uptimeMatch[1]) * 1440 + Number(uptimeMatch[2]) * 60
          : uptimeMatch[3] !== undefined
            ? Number(uptimeMatch[3]) * 60 + Number(uptimeMatch[4])
            : Number(uptimeMatch[5])
        : null
      measurements.inspectorIndependent = {
        ...independent,
        panelMinutes,
        kernelMatches:
          family !== null &&
          (family === 'windows'
            ? /windows|msys|mingw|cygwin/i.test(inspector.text)
            : family === 'darwin'
              ? /darwin|mac ?os/i.test(inspector.text)
              : /linux/i.test(inspector.text)),
        // The panel prints uptime at the coarsest unit it has (`1d 0h`), so a
        // day-granularity reading is only exact to an hour.
        toleranceMinutes: uptimeMatch && uptimeMatch[1] !== undefined ? 60 : 2,
        uptimeWithinTolerance:
          independent.uptimeMinutes !== null &&
          panelMinutes !== null &&
          Math.abs(independent.uptimeMinutes - panelMinutes) <=
            (uptimeMatch && uptimeMatch[1] !== undefined ? 60 : 2),
      }
      notes.push(
        `inspector independent read: ${JSON.stringify(measurements.inspectorIndependent)}`,
      )
      if (!measurements.inspectorIndependent.kernelMatches) {
        check(
          false,
          `the inspector did not show the server's kernel ${kernel}: ${inspector.text.slice(0, 200)}`,
        )
      }
      if (
        panelMinutes !== null &&
        independent.uptimeMinutes !== null &&
        !measurements.inspectorIndependent.uptimeWithinTolerance
      ) {
        check(
          false,
          `the inspector uptime disagrees with the server: panel=${panelMinutes}m independent=${independent.uptimeMinutes}m (tolerance ${measurements.inspectorIndependent.toleranceMinutes}m)`,
        )
      }
    } else {
      notes.push(
        'NOT_RUN inspector independent read: fixture key/user unavailable',
      )
    }

    if (inspector.percentages.length > 0 && !inspector.hasMetrics) {
      check(
        false,
        `the inspector showed percentages with no metric data: ${JSON.stringify(inspector.percentages)}`,
      )
    }
    if (inspector.hasNoSession) {
      // The fixed empty state: the panel says why it has nothing. This is the case
      // e2e-04 found — before the fix the body was "Server inspectorRefreshClose" with
      // no explanation at all.
      notes.push(
        `inspector no-session state: ${JSON.stringify(inspector.text)}`,
      )
      return
    }
    if (!inspector.hasError && !inspector.hasRunning && !inspector.hasMetrics) {
      // No state marker at all: it rendered something, but nothing says what. That is
      // the "looks like it works" failure the design's null-not-zero rule prevents.
      check(
        false,
        `the inspector showed neither an error, a running state, nor metrics: ${JSON.stringify(inspector.text)}`,
      )
    }
  })

  it('the AI dock renders its destination and refuses an unreviewed send', async () => {
    // The two UI-visible rules: the destination is printed, and selecting text is not
    // consent. With no approved context the dock must show its no-selection state
    // rather than a Send button that would post something the user never reviewed.
    const opened = await runPaletteAction('Open the AI assistant')
    const state = await readState()
    if (!state.panelExists || state.occupant !== 'ai') {
      // The binary under test is built with the `ai` feature (the workflow builds with
      // `--features gui-e2e`, and this dock is part of the default UI). A dock that
      // does not mount is a defect; the old NOT_RUN path would have called a build
      // without the feature "unavailable" even when the feature was present.
      check(
        false,
        `the AI dock is REQUIRED but did not open: ${JSON.stringify(opened)} ` +
          `(panelExists=${state.panelExists}, occupant=${state.occupant})`,
      )
    }

    const dock = await browser.execute(() => {
      const root = document.querySelector('[data-testid="ai-dock"]')
      if (!root) return null
      return {
        // Not truncated: the first version sliced to 400 characters, which cut the
        // text *before* the "nothing is run automatically" footer, so the assertion
        // below failed on a product that is correct. A diagnostic string that hides
        // what is being asserted is worse than none.
        text: (root.textContent ?? '').replace(/\s+/g, ' ').trim(),
        hasEndpoint:
          document.querySelector('[data-testid="ai-endpoint"]') !== null,
        noSelection:
          document.querySelector('[data-testid="ai-no-selection"]') !== null,
        contextPreview:
          document.querySelector('[data-testid="ai-context-preview"]') !== null,
        // The standing promise, which must be on screen without scrolling for it.
        // The product's sentence is "Nothing is run automatically." — the first
        // version's pattern looked for "not run automatically" and therefore failed
        // on a dock that says exactly the right thing. Matched against the promise
        // rather than a phrase recalled from the design note.
        saysNeverRuns:
          /nothing is run automatically|rien n’est exécuté|不会自动执行/i.test(
            root.textContent ?? '',
          ),
      }
    })
    measurements.aiDock = dock
    if (!dock) check(false, 'the AI dock rendered no body')
    notes.push(`ai dock text: ${JSON.stringify(dock.text)}`)

    if (!dock.saysNeverRuns) {
      check(false, 'the AI dock must state that nothing is run automatically')
    }
    if (dock.contextPreview && dock.noSelection) {
      check(
        false,
        'the AI dock showed both a context preview and a no-selection state',
      )
    }
  })

  it('the local resource card reads the active SSH host without a model', async () => {
    const opened = await runPaletteAction('Open the AI assistant')
    const state = await readState()
    if (!state.panelExists || state.occupant !== 'ai') {
      check(
        false,
        `the AI dock is REQUIRED but did not open: ${JSON.stringify(opened)} ` +
          `(panelExists=${state.panelExists}, occupant=${state.occupant})`,
      )
    }

    const entry = await browser.execute(hasSshSession => {
      const root = document.querySelector(
        '[data-testid="genui-resource-entry"]',
      )
      if (!root) return null
      const button = root.querySelector('button')
      return {
        text: (root.textContent ?? '').replace(/\s+/g, ' ').trim(),
        enabled: button ? !button.disabled : false,
        hasSession: hasSshSession,
      }
    }, Boolean(process.env.GUI_E2E_SSH_PORT))
    if (!entry) check(false, 'the AI dock rendered no GenUI resource entry')
    measurements.genuiEntry = entry
    notes.push(`genui resource entry: ${JSON.stringify(entry)}`)

    if (!process.env.GUI_E2E_SSH_PORT) {
      if (entry.enabled)
        check(false, 'the GenUI entry is enabled with no SSH session')
      return
    }
    if (!entry.enabled) {
      check(false, 'the GenUI entry is disabled while an SSH tab is connected')
    }
    await browser.execute(() => {
      const root = document.querySelector(
        '[data-testid="genui-resource-entry"]',
      )
      root?.querySelector('button')?.click()
    })
    const deadline = Date.now() + 30_000
    let card = null
    while (Date.now() < deadline) {
      card = await browser.execute(() => {
        const root = document.querySelector(
          '[data-testid="genui-resource-card"]',
        )
        if (!root) return null
        const text = (root.textContent ?? '').replace(/\s+/g, ' ').trim()
        const observed = root
          .querySelector('[data-zw-genui-id="observed"]')
          ?.textContent?.trim()
        const status = root
          .querySelector('[data-zw-genui-id="status"]')
          ?.textContent?.trim()
        const load = root
          .querySelector('[data-zw-genui-id="load"]')
          ?.textContent?.trim()
        const memory = root
          .querySelector('[data-zw-genui-id="memory"]')
          ?.textContent?.trim()
        const disk = root
          .querySelector('[data-zw-genui-id="disk"]')
          ?.textContent?.trim()
        const settledStatus = /^(?:collected|collecté|采集完成)$/i.test(
          status ?? '',
        )
        const hasReading = value =>
          value !== undefined &&
          value !== '' &&
          value !== '—' &&
          value !== 'N/A'
        const settled =
          settledStatus &&
          observed !== undefined &&
          !observed.endsWith('—') &&
          hasReading(memory) &&
          hasReading(disk)
        return {
          text,
          mounted: document.querySelector('[data-zw-genui-surface]') !== null,
          settled,
          observed,
          status,
          load,
          memory,
          disk,
          hasFailure: /failed|échec|失败/i.test(text),
          diagnostics: Array.from(
            root.querySelectorAll('[role="alert"], [data-zw-genui="fault"]'),
            node => (node.textContent ?? '').trim(),
          ),
        }
      })
      if (card?.settled) break
      await browser.pause(250)
    }
    measurements.genuiCard = card
    if (!card)
      check(false, 'the GenUI card did not settle into a visible state')
    notes.push(`genui card: ${JSON.stringify(card?.text)}`)
    if (!card.mounted)
      check(false, 'the GenUI card rendered without its zw-genui-surface host')
    if (card.hasFailure)
      check(
        false,
        `the GenUI card failed to read the live host: ${JSON.stringify(card.text)}`,
      )
    if (!card.settled)
      check(false, `the GenUI card never settled: ${JSON.stringify(card.text)}`)

    await browser.execute(() => {
      const root = document.querySelector('[data-testid="genui-resource-card"]')
      root?.querySelector('button')?.click()
    })
    const closed = await browser
      .waitUntil(
        async () =>
          browser.execute(
            () =>
              document.querySelector('[data-testid="genui-resource-card"]') ===
              null,
          ),
        { timeout: 5_000, interval: 100 },
      )
      .catch(() => false)
    if (!closed) check(false, 'the GenUI card did not close')
    const after = await readState()
    if (!after.terminalCanvas)
      check(false, 'closing the GenUI card removed the terminal canvas')
  })

  // ## There is no "records what could not be verified" case any more
  //
  // That case asserted nothing — its body was three `notes.push` calls — yet it counted
  // as one of the six cases "passing", which is how a suite reports 6/6 while one sixth
  // of it could not fail. The gaps it listed are real, so they are declared here in
  // `after()` as structured `NOT_RUN` entries, where they are counted as NOT_RUN rather
  // than as passes.

  after(async () => {
    /*
     * Gaps that this environment genuinely cannot close.
     *
     * Declared once, as data, so the evidence file carries them without a fake case
     * inflating the pass count. Each names what would be needed to close it.
     */
    const GAPS = [
      {
        id: 'real-model-answer',
        classification: 'EXTERNAL_ENVIRONMENT',
        reason: 'no OpenAI-compatible endpoint in this environment',
        needs:
          'a model endpoint (BLOCKED_EXTERNAL; the suite must not consume a paid key)',
      },
      {
        /*
         * Covered by another spec, not unverified.
         *
         * `e2e-05` drives the whole workflow on every platform — enable through the
         * Settings switch, select text in a live terminal, capture the draft, name it,
         * save it, read the row back from SQLite, close and reopen the dock. Recording
         * it here as an open gap made the same capability appear twice in the matrix:
         * once PASS and once NOT_RUN, which reads as "half done" and invites someone
         * to re-implement a shipped feature.
         *
         * The claim is only as good as that spec's evidence, so it names the case
         * explicitly rather than saying "covered elsewhere".
         */
        id: 'snippet-draft-capture',
        classification: 'COVERED_ELSEWHERE',
        reason: 'driven end to end by e2e-05, not by this spec',
        needs: 'nothing — see e2e-05/snippet-draft-save and its PASS verdict',
        coveredBy: 'e2e-05',
      },
    ]
    for (const gap of GAPS) {
      notes.push(`NOT_RUN ${gap.id}: ${gap.reason} (needs ${gap.needs})`)
    }
    const notRunCount = notes.filter(note => note.includes('NOT_RUN')).length
    const verdict =
      failures.length > 0 ? 'FAIL' : notRunCount > 0 ? 'PARTIAL' : 'PASS'
    await writeEvidence(CASE, {
      verdict,
      notes: notes.join('\n'),
      error:
        failures.length > 0
          ? failures.map(f => `${f.title}: ${f.error}`).join('\n')
          : undefined,
      extra: { measurements, failures, notRunCount, gaps: GAPS },
    })
  })
})
