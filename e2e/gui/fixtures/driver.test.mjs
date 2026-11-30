// The GUI driver helper, tested against a fake browser.
//
// ## What can and cannot be tested here
//
// Anything that needs a real WebView — whether Radix really opens on `pointerdown`,
// whether Element Send Keys really reaches React — can only be answered by the GUI
// suite, and `zz-radix-probe` does that experimentally.
//
// What *can* be pinned here is the part that keeps getting re-diagnosed: **which
// failure kind a given situation produces**. A helper that reports
// `ELEMENT_UNREACHABLE` for a missing element, or that treats "clicked" as "the product
// reacted", sends the next reader after the wrong cause. That is a property of this
// module's logic, and a fake browser is enough to test it.

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { FAILURE_KINDS, clearInput, describeElement, runTerminalCommand } from './driver.mjs'

/**
 * The smallest object the helper actually uses.
 *
 * Deliberately not a general WebDriver mock: every method here exists because one call
 * site needs it, so a change to the helper that starts using something else fails
 * loudly instead of working against an over-permissive fake.
 */
function fakeBrowser({ element = null, executeResult = null, waitResult = false } = {}) {
  const calls = []
  const elementHandle = {
    waitForExist: async () => element !== null,
    waitUntil: async () => waitResult,
    click: async () => {
      calls.push('click')
    },
    clearValue: async () => {
      calls.push('clearValue')
    },
    addValue: async value => {
      calls.push(`addValue:${value}`)
    },
  }
  return {
    calls,
    async $(selector) {
      calls.push(`$:${selector}`)
      return elementHandle
    },
    async execute(script, arg) {
      calls.push('execute')
      if (typeof executeResult === 'function') return executeResult(arg)
      return executeResult
    },
    async waitUntil(predicate) {
      calls.push('waitUntil')
      await predicate()
      return waitResult
    },
    async keys(key) {
      calls.push(`keys:${key}`)
    },
    async saveScreenshot() {
      calls.push('saveScreenshot')
    },
  }
}

describe('describeElement distinguishes present from usable', () => {
  it('reports found: false for a missing element', async () => {
    const browser = fakeBrowser({ executeResult: { found: false } })
    assert.deepEqual(await describeElement(browser, '[data-testid="x"]'), { found: false })
  })

  it('carries the attributes a diagnosis needs', async () => {
    /*
     * The measured shape of the dropdown defect: the trigger existed, had the right
     * testid, and was covered — so `aria-expanded` stayed false and the menu never
     * mounted. Reading those three separately is what separates "the click did not
     * arrive" from "the click arrived and Radix ignored it".
     */
    const browser = fakeBrowser({
      executeResult: {
        found: true,
        visible: true,
        enabled: true,
        topmostIsSelf: false,
        ariaExpanded: 'false',
        dataState: 'closed',
      },
    })
    const description = await describeElement(browser, '[data-testid="host-card-actions-trigger"]')
    assert.equal(description.ariaExpanded, 'false')
    assert.equal(description.dataState, 'closed')
    assert.equal(description.topmostIsSelf, false)
  })
})

describe('clearInput reports rather than throws', () => {
  it('reports the value the DOM holds after clearing', async () => {
    /*
     * The RESET_TO_DEFAULT finding, as a property of the helper: a field that keeps its
     * value must come back as `cleared: false` with the value attached, so the caller can
     * record "the product did not clear" instead of the harness raising on it.
     */
    const browser = fakeBrowser({ element: {}, executeResult: '3600' })
    const result = await clearInput(browser, 'input[name="delay"]')
    assert.deepEqual(result, { domValue: '3600', cleared: false, kind: null })
    assert.ok(browser.calls.includes('clearValue'))
  })

  it('reports a genuinely cleared field', async () => {
    const browser = fakeBrowser({ element: {}, executeResult: '' })
    assert.deepEqual(await clearInput(browser, 'input[name="delay"]'), {
      domValue: '',
      cleared: true,
      kind: null,
    })
  })

  it('names a missing element instead of a null success', async () => {
    const browser = fakeBrowser({ element: null })
    const result = await clearInput(browser, 'input[name="delay"]')
    assert.equal(result.cleared, false)
    assert.equal(result.kind, FAILURE_KINDS.ELEMENT_MISSING)
  })
})

describe('runTerminalCommand requires the output line, not the echo', () => {
  it('treats a bare echo as not run', async () => {
    /*
     * The exact false pass this exists to prevent: the buffer holds `echo rc05-before`
     * because the command was typed, and nothing else. A `includes(token)` check passes
     * here; line equality does not.
     */
    const browser = fakeBrowser({
      element: {},
      executeResult: false,
      waitResult: false,
    })
    const result = await runTerminalCommand(browser, 'rc05-before-123')
    assert.equal(result.ran, false)
    assert.equal(result.kind, FAILURE_KINDS.PRODUCT_STATE_MISMATCH)
  })

  it('types through Element Send Keys, not a DOM assignment', async () => {
    const browser = fakeBrowser({ element: {}, waitResult: true })
    await runTerminalCommand(browser, 'rc05-after-123')
    assert.ok(browser.calls.includes('addValue:echo rc05-after-123'))
    assert.ok(browser.calls.includes('keys:Enter'))
  })

  it('names a missing terminal as a harness limit rather than a product failure', async () => {
    const browser = fakeBrowser({ element: null })
    const result = await runTerminalCommand(browser, 'rc05-after-123')
    assert.equal(result.ran, false)
    assert.equal(result.kind, FAILURE_KINDS.HARNESS_UNSUPPORTED)
  })
})
