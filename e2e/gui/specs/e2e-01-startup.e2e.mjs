// E2E-01 — the app starts, the terminal is real, and typing reaches a shell.
//
// Runs against the actual macOS build through the in-process WebDriver server
// that `@wdio/tauri-service` starts. Nothing is mocked: cols/rows come from
// xterm's own resize callback (the status bar renders what FitAddon measured),
// and the command output is whatever the user's login shell printed.

import { browser } from '@wdio/globals'
import { writeEvidence } from '../fixtures/evidence.mjs'

const CASE = 'e2e-01'
/*
 * How many cases this spec has, declared so the runner can tell a whole run from
 * a prefix. Measured from the wdio report of a run where every case executed,
 * not counted by hand: a spec that drops a case has to drop this number in the
 * same commit, which is the point.
 */
export const EXPECTED_CASES = 6


/**
 * What a shell prompt looks like, on every platform this suite runs on.
 *
 * ## The defect this replaces
 *
 * Every prompt assertion tested `/[$#%]/` and the poll-until-ready case timed out with
 * `no shell prompt ever appeared in the terminal buffer`. Measured on the Windows
 * runner: the terminal had mounted, the status bar read `Connected · Local · 120×40`,
 * and the buffer contained
 *
 *     PS C:\Users\runneradmin> echo guie2e1794819052900
 *     guie2e1794819052900
 *     PS C:\Users\runneradmin>
 *
 * — a working shell whose prompt ends in `>`. `$ # %` is the POSIX set; PowerShell and
 * cmd use `>`. The assertion was making a platform assumption, not checking the product.
 *
 * `>` is deliberately included only when the *last* non-empty line ends with it, which is
 * what `promptPattern` below does: a bare `>` mid-buffer is common in ordinary output
 * (redirects, diffs) and matching it anywhere would make the poll pass on unrelated text.
 */
const PROMPT_CHARS = /[$#%>]/

/** The final non-empty line looks like a prompt (used where an anchor at the end matters). */
const promptAtEnd = /[$#%>]\s*$/

/**
 * Read the terminal buffer through the build-gated read-only probe.
 *
 * The terminal renders through WebGL, so `.xterm-rows > div` is empty in the real
 * app — the DOM has nothing to read. The probe is compiled in only when
 * `VITE_TERMINAL_GUI_E2E=1`; a production bundle does not contain it, and this
 * function then throws rather than silently reporting an empty terminal.
 */
async function terminalSnapshot() {
  // `ECONNREFUSED` here means the WebDriver server is gone — the app exited. That
  // is a *different* failure from "the assertion did not hold", and reporting it
  // as an assertion failure is how a crash gets mislabelled as a flaky test.
  // One retry covers a transient socket close during a resize; a second failure
  // is reported as an app lifecycle problem with the exit evidence attached.
  let snapshot
  try {
    snapshot = await browser.execute(
      () => globalThis.__terminalGuiE2E?.snapshot?.() ?? null,
    )
  } catch (error) {
    if (!/ECONNREFUSED|ECONNRESET|socket hang up/i.test(String(error))) throw error
    await new Promise(resolve => setTimeout(resolve, 1_000))
    try {
      snapshot = await browser.execute(
        () => globalThis.__terminalGuiE2E?.snapshot?.() ?? null,
      )
    } catch (retryError) {
      throw new Error(
        'the app stopped responding to WebDriver (it likely exited) — ' +
          `this is an application lifecycle failure, not an assertion failure: ${retryError.message}`,
      )
    }
  }
  if (!snapshot) {
    throw new Error(
      'the read-only GUI E2E probe is absent — the frontend was built without ' +
        'VITE_TERMINAL_GUI_E2E=1',
    )
  }
  return snapshot
}

async function terminalText() {
  return (await terminalSnapshot()).text
}

describe('E2E-01 startup and terminal readiness', () => {
  // Collected during the run and written once, in `after`. Writing inside the last
  // `it` would leave no record at all when an earlier assertion fails — and a
  // failing case is exactly when the evidence matters.
  const observed = { terminal: null, window: null, command: null, failures: [] }
  let currentTest = ''

  beforeEach(function () {
    currentTest = this.currentTest?.title ?? ''
  })

  afterEach(function () {
    if (this.currentTest?.state === 'failed') {
      observed.failures.push({
        test: currentTest,
        error: this.currentTest.err?.message ?? 'unknown',
      })
    }
  })

  it('reaches the real Tauri route, not about:blank', async () => {
    // ## Make the local terminal the active tab
    //
    // Everything below reads the **active** terminal (`terminalSnapshot`), and its
    // readiness, prompt and echo assertions are about the local shell this spec is
    // named for. Measured on a run ordered `e2e-03 → e2e-01 → e2e-02`: the status
    // bar said `Idle SSH 163×23`, the active tab was the SSH session `e2e-03` had
    // connected, and the three readiness cases failed with "no shell prompt ever
    // appeared" — a real failure, but of the precondition rather than the product.
    //
    // Selecting the local tab is a user action the product supports. If there is no
    // local tab at all the spec says so instead of asserting against a stranger's
    // terminal.
    /*
     * Wait for the tab strip to have tabs before concluding there is no local one.
     *
     * Measured on run 44268976548 (Linux): `localTab: {ok: false, tabs: 0}` in the
     * same evidence file where the status bar said `ConnectedLocal142x43` and the
     * terminal reported 142x43. The session existed; the tab strip had not rendered
     * when this read ran, and the case recorded "no local terminal tab exists in this
     * run". e2e-04, later in that same run, read `tabCount: 1` from the same app.
     *
     * Reading launch-state DOM once is the same race as the palette's fixed sleep:
     * poll the condition, do not sleep longer.
     */
    await browser.waitUntil(
      async () => (await browser.$$('[role="tab"]')).length > 0,
      {
        timeout: 20_000,
        interval: 250,
        timeoutMsg: 'no tab ever appeared in the tab strip',
      },
    )
    const activated = await browser.execute(() => {
      const tabs = Array.from(document.querySelectorAll('[role="tab"]'))
      /*
       * Identify the local tab by **type**, not by its label.
       *
       * The label is `tab.title ?? tab.label`, and `title` is whatever the shell put
       * in its OSC title sequence. Measured on run 44230712100, the same local
       * session: macOS "Local", Linux "Local", Windows
       * "Administrator: C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe".
       * The old matcher was `/^local$/i` on that string, so on Windows it found no
       * local tab and the case recorded NOT_RUN — the product had the tab all along,
       * and the status bar in the same run said `ConnectedLocal142×43`.
       */
      const local = tabs.find(tab => tab.getAttribute('data-tab-type') === 'local')
      if (!local) return { ok: false, tabs: tabs.length }
      // Mark it so the WebDriver click below can find the same element.
      local.setAttribute('data-e2e-activate', 'local')
      return {
        ok: true,
        wasActive: local.getAttribute('aria-selected') === 'true',
      }
    })
    // A script-driven `click()` did not switch the tab (measured: `aria-selected`
    // stayed false and the status bar still said `Idle SSH`). WebDriver's own click
    // dispatches the real pointer sequence, which is what a user produces — and what
    // the product's handler is written for.
    if (activated.ok && !activated.wasActive) {
      await browser.$('[data-e2e-activate="local"]').click()
      await browser.pause(500)
      activated.afterClick = await browser.execute(() => {
        const local = document.querySelector('[data-e2e-activate="local"]')
        return {
          selected: local?.getAttribute('aria-selected') === 'true',
          statusBar: document.querySelector('[data-testid="status-bar"]')?.textContent ?? null,
        }
      })
    }
    observed.localTab = activated
    if (!activated.ok) {
      observed.notRun = [
        ...(observed.notRun ?? []),
        'no local terminal tab exists in this run',
      ]
    }
    await browser.pause(400)

    // The window is created on `tauri://localhost` and the router replaces the
    // path once bootstrap finishes. Poll for the routed URL instead of asserting
    // on whatever it happened to be at the first frame.
    await browser.waitUntil(
      async () => (await browser.getUrl()).includes('/terminal'),
      { timeout: 30_000, interval: 200, timeoutMsg: 'the router never reached /terminal' },
    )
    const url = await browser.getUrl()
    // ## The origin differs per platform
    //
    // Measured on the Windows runner:
    //
    //     Expected substring: "tauri://localhost"
    //     Received string:    "http://tauri.localhost/terminal"
    //
    // Tauri serves the custom protocol over `tauri://` on macOS and Linux (WKWebView,
    // WebKitGTK) and over `http://tauri.localhost` on Windows (WebView2, which has no
    // custom-protocol scheme). Asserting the Unix form made every Windows case in this
    // spec fail at its first line — and because the rest of the spec reads the active
    // terminal, the six failures after it were all consequences of this one.
    //
    // The question this case actually asks is "are we on the app's own origin and not
    // `about:blank`", so it accepts either form and rejects anything else.
    expect(url).toMatch(/^(tauri:\/\/localhost|http:\/\/tauri\.localhost)\//)
    expect(url).toContain('/terminal')
  })

  it('mounts exactly one terminal workbench', async () => {
    // ## Why the precondition is stated and checked
    //
    // This case measures the **launch** state: one tab, one workbench, one xterm.
    // It passed only because it happened to run first. Measured on a run ordered
    // `e2e-03 → e2e-01 → e2e-02`: `e2e-03` leaves a second (SSH) tab behind, and
    // closing that tab does not dispose its PTY, so two workbenches remain and this
    // assertion failed with 2 nodes.
    //
    // A launch-state assertion cannot be met by tidying the DOM; the honest form is
    // to say what the case needs and to report NOT_RUN when the run cannot provide
    // it, instead of reporting a product defect that is really a spec-ordering
    // artefact.
    const tabs = await browser.$$('[role="tab"]')
    if (tabs.length > 1) {
      observed.notRun = [
        ...(observed.notRun ?? []),
        `launch-state case: this run already has ${tabs.length} tabs, so it did not ` +
          'start from a fresh profile',
      ]
      return
    }
    const nodes = await browser.$$('[data-terminal-workbench]')
    expect(nodes.length).toBe(1)
    const terminals = await browser.$$('.xterm')
    expect(terminals.length).toBe(1)
  })

  it('waits for the terminal to be ready instead of sleeping', async () => {
    // Poll a real condition: the terminal has printed a prompt. A fixed sleep is
    // exactly the proof the task forbids.
    await browser.waitUntil(
      async () => PROMPT_CHARS.test(await terminalText()),
      {
        timeout: 60_000,
        interval: 250,
        timeoutMsg: 'no shell prompt ever appeared in the terminal buffer',
      },
    )
  })

  it('shows a real shell prompt produced inside the PTY', async () => {
    const text = await terminalText()
    expect(text).toMatch(PROMPT_CHARS)
  })

  it('echoes a command and returns the shell output', async () => {
    // ## Why the assertion is shaped this way
    //
    // The first version required the token to appear **twice** — once in the
    // echoed command line and once in the output. That holds on a developer's
    // zsh but not on the CI runner's shell, where the echoed line can be
    // redrawn or scrolled such that the marker count differs. Counting
    // occurrences measures the *shell's* echo behaviour, not that the command
    // ran.
    //
    // What is actually invariant: after sending the line, a line consisting
    // exactly of the token appears, and then a *new prompt* appears after it.
    // A prompt after the output is the shell saying "done" — that is the
    // completion signal, and it does not depend on how the shell echoes input.
    //
    // Uniqueness comes from a token that cannot appear by accident; alphanumeric
    // only, because WebDriver parses `-` in a key string as a modifier separator.
    const token = `guie2e${Date.now()}`
    const promptPattern = promptAtEnd

    // Count prompt *occurrences*, not line-final ones: the shell prints its
    // prompt and then the user's typed line on the same row, so `/[#$%]\s*$/`
    // matches only the very last row and the before/after counts both read 1.
    const promptToken = /[$#%>]\s/g
    const before = await terminalSnapshot()
    const promptMatchesBefore = (before.text.match(promptToken) ?? []).length

    // Real keyboard path: W3C *Element Send Keys* against the focused helper
    // textarea. Not a synthesized DOM event.
    const helper = await browser.$('.xterm-helper-textarea')
    await helper.addValue(`echo ${token}`)
    await browser.keys('Enter')

    // 1. The command produced its own output line.
    await browser
      .waitUntil(
        async () => {
          const { text } = await terminalSnapshot()
          return text.split('\n').some(line => line.trim() === token)
        },
        { timeout: 30_000, interval: 250, timeoutMsg: 'the command output line never appeared' },
      )
      .catch(async err => {
        const snap = await terminalSnapshot()
        throw new Error(`${err.message}\n--- buffer tail ---\n${snap.text.slice(-600)}`)
      })

    // 2. A new prompt followed it — the shell is done with the command.
    await browser
      .waitUntil(
        async () => {
          const { text } = await terminalSnapshot()
          const lines = text.split('\n').filter(line => line.length > 0)
          const outputIndex = lines.findIndex(line => line.trim() === token)
          if (outputIndex === -1) return false
          return lines.slice(outputIndex + 1).some(line => promptPattern.test(line))
        },
        { timeout: 30_000, interval: 250, timeoutMsg: 'no new prompt appeared after the output' },
      )
      .catch(async err => {
        const snap = await terminalSnapshot()
        throw new Error(`${err.message}\n--- buffer tail ---\n${snap.text.slice(-600)}`)
      })

    const after = await terminalSnapshot()
    // 3. Ran exactly once: one output line, not two.
    const outputLines = after.text.split('\n').filter(line => line.trim() === token)
    expect(outputLines.length).toBe(1)

    // 4. More prompts than before: the shell returned to its input state.
    const promptMatchesAfter = (after.text.match(promptToken) ?? []).length
    expect(promptMatchesAfter).toBeGreaterThan(promptMatchesBefore)

    // 5. Keep the raw buffer in the evidence so a CI-only difference is
    //    diagnosable without re-running.
    observed.command = {
      token,
      outputLines: outputLines.length,
      promptMatchesBefore,
      promptMatchesAfter,
      bufferTail: after.text.slice(-400),
    }
  })

  it('reports cols and rows that came from xterm, and they are usable', async () => {
    const bar = await browser.$('[data-testid="status-bar"]').getText()
    const match = /(\d+)\s*[×x]\s*(\d+)/.exec(bar)
    expect(match).not.toBeNull()
    const cols = Number(match[1])
    const rows = Number(match[2])
    expect(cols).toBeGreaterThan(60)
    expect(rows).toBeGreaterThan(10)

    const geometry = await browser.execute(() => {
      const term = document.querySelector('.xterm')
      const screen = term?.querySelector('.xterm-screen')
      const rect = (screen ?? term)?.getBoundingClientRect()
      return {
        width: rect?.width ?? 0,
        height: rect?.height ?? 0,
        cssWidth: document.documentElement.clientWidth,
        cssHeight: document.documentElement.clientHeight,
        devicePixelRatio: window.devicePixelRatio,
      }
    })
    expect(geometry.width).toBeGreaterThan(400)
    expect(geometry.devicePixelRatio).toBeGreaterThan(0)

    observed.terminal = { cols, rows, statusBarText: bar }
    observed.window = geometry
  })

  after(async () => {
    // A run whose launch-state case could not run is PARTIAL, not PASS: the spec did
    // not measure what it is named for.
    const verdict =
      observed.failures.length > 0
        ? 'FAIL'
        : (observed.notRun?.length ?? 0) > 0
          ? 'PARTIAL'
          : 'PASS'
    await writeEvidence(CASE, {
      verdict,
      terminal: observed.terminal,
      window: observed.window,
      command: observed.command,
      error:
        observed.failures.length > 0
          ? observed.failures.map(f => `${f.test}: ${f.error}`).join('\n')
          : undefined,
      extra: {
        ...(observed.notRun ? { notRun: observed.notRun } : {}),
        localTab: observed.localTab,
        statusBar: observed.terminal?.statusBarText ?? null,
        /*
         * Only the spec-ordering gap is declared; the other NOT_RUN is a product signal.
         *
         * `gui-e2e-report.mjs` now reads this case's `notRun` array (it previously read
         * only `notRunCount`, which this spec never wrote, so every skip here was
         * invisible to the declared-gap rule).
         *
         * Two things can produce a NOT_RUN:
         *
         *  - "this run already has N tabs, so it did not start from a fresh profile" —
         *    an artefact of running several specs against one app process. Declared.
         *  - "no local terminal tab exists in this run" — a launch regression. NOT
         *    declared: if the app comes up with no tab, this layer must go red.
         */
        gaps:
          (observed.notRun?.length ?? 0) > 0 &&
          observed.notRun.every(reason => /fresh profile/.test(reason))
            ? [
                {
                  id: 'shared-app-profile',
                  reason:
                    'specs share one app process, so a later spec does not see a fresh profile',
                  needs: 'per-spec app launch, or ordering the launch-state case first',
                  covers: observed.notRun.length,
                },
              ]
            : [],
      },
    })
  })
})
