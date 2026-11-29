// DDQ16 — the reconnect policy must be applied before anything can open a connection.
//
// ## What the audit found
//
// `applyReconnectSettings(s)` sat at the *end* of the startup apply block, behind
// `syncCloseToTray` and the extension registry. Startup workspace recovery runs in
// parallel (`useStartupWorkspaceRecovery`), so a restored remote tab could begin its
// first connection — and fail, and start its ladder — while those awaits were still
// outstanding. The ladder then walked the constructor defaults (500 ms × 5) instead of
// the numbers the user had saved.
//
// ## Why this is a source-order test and not a rendering test
//
// The race is between two effects' awaits, and jsdom cannot reproduce the timing: the
// manager singleton would have to be observed mid-startup. What *can* be pinned is the
// ordering that removes the race — the policy is applied before the first await that
// follows the settings read. A rendering test that waited for the app to settle would
// pass on the old code, because by then everything had been applied.
//
// The failure this guards is a silent reordering during a refactor, so the assertion is
// on relative positions rather than line numbers.

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// jsdom defines `__dirname`-style globals differently; this walks up from the test's
// own location to the source root, which is the directory holding every `/@` path.
const source = readFileSync(
  path.resolve(import.meta.dirname, '../../App.tsx'),
  'utf8',
)

/** `/* … *\/` and `// …` removed, so prose about awaits is not mistaken for one. */
function stripComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/[^\n]*/g, '$1')
}

describe('DDQ16 — startup applies the reconnect policy early', () => {
  it('applies the policy immediately after the settings read', () => {
    const read = source.indexOf('const s = await getAppSettings()')
    const apply = source.indexOf('applyReconnectSettings(s)')
    expect(read, 'App.tsx must read settings').toBeGreaterThan(-1)
    expect(apply, 'App.tsx must apply the reconnect policy').toBeGreaterThan(-1)

    /*
     * Only the settings read may sit between them. A comment block is allowed — the
     * explanatory comment there mentions "await" — so comments are stripped first;
     * another real `await` is not allowed, because that is the window workspace
     * recovery can use.
     */
    const between = stripComments(
      source.slice(read + 'const s = await getAppSettings()'.length, apply),
    )
    expect(between).not.toMatch(/\bawait\b/)
  })

  it('applies it before the close-to-tray and extension awaits', () => {
    /*
     * These are the two awaits that used to precede it. Named explicitly because they
     * are what a refactor would most plausibly move back above the apply (they read from
     * the same settings row and look like they belong together).
     */
    const apply = source.indexOf('applyReconnectSettings(s)')
    for (const later of ['await syncCloseToTray', 'await applyEnabledExtensions']) {
      const index = source.indexOf(later)
      expect(index, `${later} must exist`).toBeGreaterThan(-1)
      expect(apply, `applyReconnectSettings must precede ${later}`).toBeLessThan(index)
    }
  })

  it('applies it exactly once', () => {
    // The first version of this block carried the call twice, with a duplicated comment —
    // a copy-paste that made the ordering argument above ambiguous.
    const calls = source.match(/applyReconnectSettings\(/g) ?? []
    // One import plus one call.
    expect(calls.length).toBe(1)
  })
})
