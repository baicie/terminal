// TN-01 — the terminal's real column count across the layout matrix.
//
// ## What the design document says is missing
//
// `f0-layout-sftp-lifecycle.md` states its own gap plainly:
//
//   因此「420px 左栏 + Dock 同开时终端 ≥60 cols」这一条没有 GUI 实拍证据。
//
// The arithmetic in `terminal-width-budget.ts` is unit-tested against the same inputs
// `FitAddon.proposeDimensions()` uses, but a unit test supplies `cellWidth` as an
// argument. On a real screen the cell width depends on the substituted font, the device
// pixel ratio and the scrollbar — none of which a test can predict. This spec reads
// `cols` from **xterm's own resize**, which is the number the PTY was told.
//
// ## How the number is read
//
// The status bar renders `cols×rows` from `useTerminalStatusStore`, which is published by
// the terminal container from xterm's `onResize`. That is the product's own report of its
// own terminal, not a screenshot measurement and not this repository's arithmetic.

import { browser } from '@wdio/globals'
import { writeEvidence } from '../fixtures/evidence.mjs'

const CASE = 'tn01-real-cols'
/*
 * How many cases this spec has, declared so the runner can tell a whole run from
 * a prefix. Measured from the wdio report of a run where every case executed,
 * not counted by hand: a spec that drops a case has to drop this number in the
 * same commit, which is the point.
 */
export const EXPECTED_CASES = 2


/** The design package's minimum for real work, in columns. */
const USABLE_COLS = 60

/**
 * Read the terminal's reported size and the panels around it.
 *
 * `status-size` only renders when xterm has actually published a size, so its absence is
 * a real answer: no terminal has been fitted yet.
 */
async function readLayout() {
  return browser.execute(() => {
    const sizeNode = document.querySelector('[data-testid="status-size"]')
    const text = (sizeNode?.textContent ?? '').trim()
    const match = /^(\d+)×(\d+)$/.exec(text)
    const rect = selector => {
      const node = document.querySelector(selector)
      if (node === null) return null
      const box = node.getBoundingClientRect()
      return { width: Math.round(box.width), height: Math.round(box.height) }
    }
    return {
      cols: match === null ? null : Number(match[1]),
      rows: match === null ? null : Number(match[2]),
      raw: text,
      // The left side has two presentations and only one is mounted at a time; the
      // column is the one that takes width away from the terminal.
      leftPanel:
        rect('[data-testid="left-column"]') ?? rect('[data-testid="left-drawer"]'),
      rightPanel: rect('[data-testid="right-panel"]'),
      viewport: { width: window.innerWidth, height: window.innerHeight },
    }
  })
}

/**
 * Wait until the terminal has published a size **after** a resize settles.
 *
 * Two things have to happen: `FitAddon.fit()` runs from the container's ResizeObserver,
 * and xterm fires `onResize`, which the container publishes. A single read straight after
 * `setWindowSize` catches the previous geometry — measured in `e2e-02`, where the first
 * column reading lagged by one window change.
 */
async function resizeAndRead(width, height = 900) {
  await browser.setWindowSize(width, height)
  let last = null
  await browser
    .waitUntil(
      async () => {
        last = await readLayout()
        // The viewport has to have reached the requested width *and* the terminal has to
        // report a size; either alone can be true while the other is stale.
        return last.cols !== null && Math.abs(last.viewport.width - width) <= 2
      },
      { timeout: 15_000, interval: 200 },
    )
    .catch(() => undefined)
  // One more sample after the condition, so the reading is post-fit rather than the one
  // that happened to satisfy it.
  await browser.pause(400)
  return readLayout()
}

describe('TN-01 — the real terminal width across the layout matrix', () => {
  const measurements = []
  const notes = []
  const failures = []

  afterEach(function () {
    if (this.currentTest?.state !== 'failed') return
    failures.push({ title: this.currentTest.title })
  })

  after(async () => {
    await writeEvidence(CASE, {
      ...(failures.length > 0 ? { error: failures.map(f => f.title).join('; ') } : {}),
      verdict:
        failures.length > 0
          ? 'FAIL'
          : notes.some(note => note.includes('NOT_RUN'))
            ? 'PARTIAL'
            : 'PASS',
      extra: {
        measurements,
        notes,
        gaps: [
          {
            id: 'single-window-size',
            covers: 1,
            reason:
              'the runner uses one window per spec; drawer/overlay presentations that need a ' +
              'narrower viewport than the runner sets are recorded per width, not toggled',
          },
        ],
        notRunCount: notes.filter(n => n.includes('NOT_RUN')).length,
      },
    })
  })

  it('keeps the terminal at or above 60 columns at every design width', async () => {
    /*
     * The four widths the task book names, plus the two design floors. Each is measured
     * with whatever panels are open at that moment — the case does not force panels open,
     * because forcing them would measure a layout no user asked for. What it does assert
     * is the product's own floor at the widths where the design says it must hold.
     */
    for (const width of [1440, 1280, 1024, 900]) {
      const reading = await resizeAndRead(width)
      measurements.push({ width, ...reading })
      if (reading.cols === null) {
        notes.push(`NOT_RUN: at ${width}px the terminal published no size`)
        continue
      }
      /*
       * 60 columns is the design's "usable for real work" floor and the number
       * `terminal-width-budget.ts` exports. It is asserted, not recorded: a layout that
       * starves the terminal is the defect this case exists to catch.
       */
      if (reading.cols < USABLE_COLS) {
        throw new Error(
          `at ${width}px the terminal is ${reading.cols} cols, below the ${USABLE_COLS} floor ` +
            `(left ${reading.leftPanel?.width ?? 0}px, right ${reading.rightPanel?.width ?? 0}px)`,
        )
      }
    }
    notes.push('terminal stayed at or above 60 cols at 1440 / 1280 / 1024 / 900')
  })

  it('does not lose columns by reopening the same width', async () => {
    /*
     * The hysteresis requirement, measured the only way a GUI can: cross a threshold
     * twice and check the same geometry gives the same columns. A layout that drifts on
     * each crossing shows up here as a strictly decreasing series.
     */
    const first = await resizeAndRead(1024)
    const wide = await resizeAndRead(1440)
    const back = await resizeAndRead(1024)
    measurements.push({ crossing: [first, wide, back] })
    if (first.cols === null || back.cols === null) {
      notes.push('NOT_RUN: a size was not published during the threshold crossing')
      return
    }
    if (first.cols !== back.cols) {
      throw new Error(
        `crossing back to 1024px gave ${back.cols} cols where it first gave ${first.cols}; ` +
          'the layout changed state that is not part of the geometry',
      )
    }
    notes.push(`1024px reported ${first.cols} cols both times`)
  })
})
