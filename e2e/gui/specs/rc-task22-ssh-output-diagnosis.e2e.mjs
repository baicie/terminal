// TASK 22 — where does the SSH session's output stop?
//
// ## What this spec is for
//
// `rc-task05` established that a gated SSH session reports `connected` while the visible
// terminal stays empty — no prompt, no banner, nothing — across four sampling points
// (after connect, after focus, after a click, after typing). The same build's smoke path
// moves 8.39 MB over the same sshd.
//
// That leaves a range of causes, and reading the code cannot choose between them:
//
//   * the bytes never reach the frontend (listener registered late, wrong session id);
//   * they reach the frontend and are dropped before xterm (queue never drained);
//   * they reach xterm and the renderer shows nothing.
//
// This spec records one row per layer, in one run, on one connection. It asserts nothing:
// a surprising result is data. `rc-task05` owns the acceptance claim; this owns the
// diagnosis.

import { browser } from '@wdio/globals'
import { writeEvidence } from '../fixtures/evidence.mjs'

const CASE = 'rc-ssh-output-diagnosis'
/*
 * How many cases this spec has, declared so the runner can tell a whole run from
 * a prefix. Measured from the wdio report of a run where every case executed,
 * not counted by hand: a spec that drops a case has to drop this number in the
 * same commit, which is the point.
 */
export const EXPECTED_CASES = 1


/**
 * Everything the page can say about the terminal the user is looking at.
 *
 * `snapshot()`/`readActiveTerminalTail` come from the probe; the scheduler and IO
 * snapshots are reachable through the same window because the probe exposes the active
 * terminal, and the container holds the diagnostics.
 */
async function layers(label) {
  return browser.execute(want => {
    const probe = globalThis.__terminalGuiE2E
    const terminals = Array.from(document.querySelectorAll('.xterm'))
    const visibleIndex = terminals.findIndex(
      node => node.closest('.invisible') === null && node.closest('.hidden') === null,
    )
    const snapshot = probe?.snapshot?.() ?? null
    return {
      label: want,
      // L3/L4 — what xterm holds.
      probePresent: typeof probe === 'object' && probe !== null,
      probeMarker: probe?.marker ?? null,
      probeCount: globalThis.__terminalGuiE2EProbes?.length ?? 0,
      xtermCount: terminals.length,
      visibleIndex,
      snapshotLines: snapshot?.lines ?? null,
      snapshotCols: snapshot?.cols ?? null,
      snapshotTextTail: (snapshot?.text ?? '').slice(-120),
      tail: probe?.readActiveTerminalTail?.() ?? '',
      /*
       * ## L4 vs L5, per terminal
       *
       * The layer that decides this task: a terminal can hold the bytes in its buffer and
       * render nothing. Measured once already — the visible SSH terminal reported
       * `bufferLen: 43` from xterm while its `.xterm-rows` element did not exist at all,
       * so the screen was blank for a reason no buffer read could show.
       *
       * Each row therefore carries both sides: what xterm holds, and what the renderer
       * produced.
       */
      perTerminal: terminals.map((node, index) => {
        const probe = (globalThis.__terminalGuiE2EProbes ?? [])[index]
        let bufferLines = null
        let bufferTail = null
        try {
          const buffer = probe?.buffer?.active
          if (buffer !== undefined && buffer !== null) {
            bufferLines = buffer.length
            const rows = []
            for (let y = Math.max(0, buffer.length - 6); y < buffer.length; y += 1) {
              const line = buffer.getLine(y)
              if (line) rows.push(line.translateToString(true))
            }
            bufferTail = rows.filter(Boolean).join(' | ').slice(-120)
          }
        } catch (error) {
          bufferTail = `ERR:${error.message}`
        }
        const rowsElement = node.querySelector('.xterm-rows')
        return {
          index,
          hidden:
            node.closest('.invisible') !== null || node.closest('.hidden') !== null,
          // L4 — xterm's own buffer.
          bufferLines,
          bufferTail,
          cols: probe?.cols ?? null,
          rows: probe?.rows ?? null,
          // L5 — what the DOM renderer produced.
          nodeClass: node.className,
          hasRendererOwnerClass: /xterm-dom-renderer-owner-\d+/.test(node.className),
          rowsElementPresent: rowsElement !== null,
          renderedRowCount: rowsElement?.children?.length ?? null,
          renderedText: (rowsElement?.textContent ?? '').replace(/\s+/g, ' ').slice(-100),
        }
      }),
      // L1 — the page's own session diagnostics, when the app exposes them.
      diagnostics: globalThis.__terminalSessionDiagnostics?.() ?? null,
      // Did `term.open` throw? A blank terminal with no renderer and no error on screen
      // is the shape of an exception swallowed by the container's own catch.
      openFailure: globalThis.__terminalOpenFailure ?? null,
      /*
       * xterm's own answer, per terminal: does it think it has a renderer? A blank screen
       * with `hasRenderer: true` means the DOM was removed after creation; with `false` it
       * means the renderer never existed. Those are different defects.
       */
      /*
       * Read xterm's own renderer state off **each registry entry**.
       *
       * The first version called `entry.rendererState()`, but the registry holds terminal
       * objects, not probe methods — `rendererState` is a probe method and only answers
       * for the active terminal. The result was `[null, null, null]`, which reads exactly
       * like "no terminal reported" and is why the field is spelled out here instead of
       * being guessed at from outside.
       */
      registryKeysSample: (globalThis.__terminalGuiE2EProbes ?? []).map(entry =>
        Object.keys(entry ?? {}).slice(0, 12),
      ),
      /*
       * `_renderService` lives on the terminal's `_core`, not on the terminal itself.
       *
       * Measured: `Object.keys(entry)` is `_store, _core, _addonManager, _publicOptions,
       * _parser, _buffer` — reading `entry._renderService` returned `{supported:false}`
       * for every terminal, which reads like "xterm does not expose this" and is really
       * "looked in the wrong object".
       */
      rendererStatePerTerminal: (globalThis.__terminalGuiE2EProbes ?? []).map(entry => {
        try {
          const core = entry?._core
          const service = core?._renderService ?? entry?._renderService
          if (!service) {
            return { supported: false, reason: 'no _renderService on the terminal or its _core' }
          }
          const value = service._renderer?.value ?? null
          /*
           * Class names are minified and collide across chunks — `Nn` for two terminals
           * and `ls` for the third proves nothing about what they are. The shape is what
           * identifies a DomRenderer: it owns a row container and a selection container.
           */
          return {
            supported: true,
            hasRenderer: typeof service.hasRenderer === 'function' ? service.hasRenderer() : null,
            rendererType: value?.constructor?.name ?? null,
            hasRowContainer: value?._rowContainer !== undefined && value?._rowContainer !== null,
            hasSelectionContainer:
              value?._selectionContainer !== undefined && value?._selectionContainer !== null,
            /*
             * ## Which kind of renderer this is, and whether that kind can draw
             *
             * `hasRowContainer` is a `DomRenderer` field and nothing else has it. Reading
             * only that field is how the product came to replace **every healthy WebGL
             * renderer** with a DOM one on every tab: a `WebglRenderer` legitimately has no
             * row container, so the check reported "cannot draw" for the best case.
             *
             * The kind is therefore identified positively, by what the renderer owns — see
             * `renderer-health.ts`, which the product uses and which this mirrors:
             *
             *   DOM    `_rowContainer` + `_selectionContainer`
             *   WebGL  a canvas attached to the terminal's `screenElement`, plus `_gl`
             *
             * The `kind` field is what makes "WebGL is working" distinguishable from "WebGL
             * was silently replaced" in the evidence, which `hasRenderer: true` alone never
             * could.
             */
            kind: (() => {
              if (!value) return 'none'
              if (value._rowContainer !== undefined || value._selectionContainer !== undefined) {
                return 'dom'
              }
              if (value._canvas instanceof HTMLCanvasElement || value._gl !== undefined) {
                return 'webgl'
              }
              return 'unknown'
            })(),
            canvasAttached: (() => {
              const canvas = value?._canvas
              const screen = core?.screenElement ?? null
              return canvas instanceof HTMLCanvasElement && screen !== null
                ? screen.contains(canvas)
                : null
            })(),
            contextAlive:
              typeof value?._gl?.isContextLost === 'function'
                ? value._gl.isContextLost() === false
                : null,
            elementClass: typeof value?._element?.className === 'string'
              ? value._element.className.slice(0, 80)
              : null,
            /*
             * Is the terminal carrying a WebGL addon, and is that addon disposed?
             *
             * The addon replaces the DOM renderer via `setRenderer(...)` and restores it
             * on dispose — so "has a renderer that is not a DomRenderer" is exactly what
             * a half-installed WebGL addon looks like.
             */
            addons: Array.from(core?._addonManager?._addons ?? []).map(addon => ({
              name: addon?.constructor?.name ?? null,
              disposed: addon?._isDisposed ?? null,
            })),
          }
        } catch (error) {
          return { supported: false, reason: String(error) }
        }
      }),
      openCalls: globalThis.__terminalOpenCalls ?? null,
      openHadElementBefore: globalThis.__terminalOpenHadElement ?? null,
    }
  }, label)
}

describe('TASK 22 — one SSH connection, every layer recorded', () => {
  const rows = []
  const notes = []
  /*
   * Mocha's per-case state is collected even though this spec asserts nothing.
   *
   * `gui-evidence-integrity.test.mjs` requires it of every evidence writer, and the reason
   * applies here too: a case that throws still returns normally from the suite, so without
   * this the evidence would describe a run that crashed as one that completed.
   */
  const caseFailures = []

  afterEach(function () {
    if (this.currentTest?.state === 'failed') {
      caseFailures.push(this.currentTest.title ?? '<unknown case>')
    }
  })

  after(async () => {
    await writeEvidence(CASE, {
      verdict: 'PARTIAL',
      ...(caseFailures.length > 0 ? { error: caseFailures.join('; ') } : {}),
      extra: {
        rows,
        notes,
        caseFailures,
        gaps: [
          {
            id: 'diagnosis-only',
            covers: 1,
            reason:
              'this spec records the layers for one connection; the acceptance verdict ' +
              'for the reconnect chain lives in rc-task05-reconnect',
          },
        ],
        notRunCount: 1,
        coverage: {
          classification: 'DIAGNOSTIC_ONLY',
          originalRequirement:
            'record each layer of a real SSH connection whose terminal appears blank',
          replacementSpec: 'rc-task23-reconnect-scenarios',
          samePlatform: true,
          equivalentOrStrongerAssertion: false,
          sourceFingerprint: process.env.GUI_E2E_SOURCE_FINGERPRINT ?? null,
          evidenceRef:
            'e2e/gui/artifacts/rc-task23-reconnect-scenarios/rc-task23-reconnect-scenarios.json',
        },
      },
    })
  })

  it('records each layer of a live SSH session that reports connected', async () => {
    const port = process.env.GUI_E2E_SSH_PORT
    if (port === undefined || port === '') {
      notes.push('NOT_RUN: no SSH fixture in this run')
      return
    }

    await browser.execute(() => {
      window.history.pushState({}, '', '/hosts')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await browser
      .waitUntil(
        async () =>
          browser.execute(() => Boolean(document.querySelector('[data-testid="hosts-reload"]'))),
        { timeout: 20_000, interval: 250 },
      )
      .catch(() => undefined)

    rows.push(await layers('hosts view rendered'))

    const clicked = await browser.execute(() => {
      const card = Array.from(document.querySelectorAll('button')).find(button =>
        (button.textContent ?? '').includes('E2E Local'),
      )
      if (card === undefined) return false
      card.click()
      return true
    })
    notes.push(`E2E Local card clicked: ${clicked}`)
    if (!clicked) {
      notes.push('NOT_RUN: the seeded host row is not in this profile')
      return
    }

    const connected = await browser
      .waitUntil(
        async () =>
          browser.execute(
            () => document.querySelector('[data-testid="tab-connection-connected"]') !== null,
          ),
        { timeout: 60_000, interval: 250 },
      )
      .then(() => true)
      .catch(() => false)
    notes.push(`reported connected: ${connected}`)

    // Sample immediately, then repeatedly — a burst that arrives late still shows up.
    for (const waitMs of [0, 1_000, 3_000, 6_000]) {
      if (waitMs > 0) await browser.pause(waitMs)
      rows.push(await layers(`after connected +${waitMs}ms`))
    }

    /*
     * Type a command and watch whether *anything* moves.
     *
     * The output of `echo <token>` is one line; the echo of the typed command is another.
     * Recording both separately is what distinguishes "input never left" from "input left
     * and output never came back".
     */
    const token = `task22${String(Date.now()).slice(-6)}`
    await browser.execute(() => globalThis.__terminalGuiE2E?.focusActiveTerminal?.() ?? false)
    const typed = await browser
      .execute(text => {
        const terminals = Array.from(document.querySelectorAll('.xterm'))
        const visible = terminals.find(
          node => node.closest('.invisible') === null && node.closest('.hidden') === null,
        )
        const textarea = visible?.querySelector('.xterm-helper-textarea')
        if (!(textarea instanceof HTMLTextAreaElement)) return { ok: false }
        textarea.focus()
        return { ok: document.activeElement === textarea }
      }, token)
      .catch(() => ({ ok: false }))
    notes.push(`visible textarea focusable: ${JSON.stringify(typed)}`)

    const beforeTyping = await layers('before typing')
    rows.push(beforeTyping)

    /*
     * ## Real keystrokes, not a value assignment
     *
     * xterm turns **keyboard events** into `onData`; writing `textarea.value` and
     * dispatching `input` is invisible to it. The first version of this case did exactly
     * that and recorded "the command never appeared", which reads like a broken input
     * path and was really a harness that never sent a key.
     *
     * `addValue` on the visible terminal's textarea is WebDriver's *Element Send Keys* —
     * the same path `e2e-01` and `ddq12` use, and the one a user's keystrokes take.
     */
    const typedVisible = await browser.execute(() => {
      const terminals = Array.from(document.querySelectorAll('.xterm'))
      const visible = terminals.find(
        node => node.closest('.invisible') === null && node.closest('.hidden') === null,
      )
      const textarea = visible?.querySelector('.xterm-helper-textarea')
      if (!(textarea instanceof HTMLTextAreaElement)) return { ok: false }
      textarea.focus()
      return { ok: document.activeElement === textarea }
    })
    notes.push(`visible textarea focused for typing: ${JSON.stringify(typedVisible)}`)
    if (typedVisible.ok) {
      /*
       * `$()` returns the first match, which is the hidden local terminal — the same
       * trap `rc-task05` hit. The visible one is selected the way the probe does it.
       */
      const helpers = await browser.$$('.xterm-helper-textarea')
      let target = null
      for (const candidate of helpers) {
        const isVisible = await browser.execute(
          node => node.closest('.invisible') === null && node.closest('.hidden') === null,
          candidate,
        )
        if (isVisible) {
          target = candidate
          break
        }
      }
      if (target !== null) {
        await target.addValue(`echo ${token}`).catch(() => undefined)
        await browser.keys('Enter')
      } else {
        notes.push('NOT_RUN: no visible xterm textarea to type into')
      }
    }
    await browser.pause(4_000)

    const afterTyping = await layers(`after typing echo ${token}`)
    rows.push(afterTyping)
    notes.push(`token appeared anywhere: ${JSON.stringify(
      await browser.execute(want => {
        const nodes = Array.from(document.querySelectorAll('.xterm'))
        return {
          inDom: nodes.map(node =>
            (node.querySelector('.xterm-rows')?.textContent ?? '').includes(want),
          ),
          inProbe: (globalThis.__terminalGuiE2E?.snapshot?.()?.text ?? '').includes(want),
        }
      }, token),
    )}`)

    /*
     * ## Does the renderer ever appear?
     *
     * The first failure boundary is that the visible terminal's xterm has 43 buffered
     * lines and no DomRenderer — `xterm-dom-renderer-owner-*` is absent and
     * `.xterm-rows` was never created. What that does NOT establish is whether the
     * renderer is permanently missing or merely late.
     *
     * A terminal attached a second time is the cheapest falsifier: if a fresh mount
     * produces a renderer, the defect is in the first attach's ordering; if it does not,
     * the fault is in something every mount shares.
     *
     * This opens a *second* tab to a different seeded host, so the comparison is between
     * two first-attaches rather than between a first and a second attach on the same
     * instance.
     */
    const otherHost = await browser.execute(() => {
      window.history.pushState({}, '', '/hosts')
      window.dispatchEvent(new PopStateEvent('popstate'))
      return true
    })
    if (otherHost) {
      await browser.pause(1_500)
      const openedSecond = await browser.execute(() => {
        const card = Array.from(document.querySelectorAll('button')).find(button =>
          (button.textContent ?? '').includes('E2E Second'),
        )
        if (card === undefined) return false
        card.click()
        return true
      })
      notes.push(`second host card clicked: ${openedSecond}`)
      if (openedSecond) {
        await browser.pause(6_000)
        const afterSecond = await layers('after connecting a second SSH host')
        rows.push(afterSecond)
        const renderers = (afterSecond.perTerminal ?? []).map(entry => ({
          index: entry.index,
          hidden: entry.hidden,
          bufferLines: entry.bufferLines,
          hasRenderer: entry.hasRendererOwnerClass,
        }))
        notes.push(`renderer presence after a second SSH host: ${JSON.stringify(renderers)}`)
      }
    }
  })
})
