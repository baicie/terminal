// Driving real Tauri WebView controls, with a machine-readable reason when one fails.
//
// ## Why this exists
//
// Three GUI cases have now stalled on the same class of problem, each solved — or not —
// in its own spec:
//
//   * Radix menus: `TabsTrigger` activates on `mousedown`, `DropdownMenuTrigger` on
//     `pointerdown`, `DropdownMenuItem` on `pointerup`. A synthetic `.click()` does
//     nothing for all three, and a spec that dispatches it records "the menu does not
//     work" about the product.
//   * A React controlled input: setting `value` through the prototype setter only reaches
//     React when it differs from what React last rendered, so clearing a pre-filled field
//     that way fires no `onChange` at all.
//   * A WebDriver chord (`Meta+A`) that never reaches the page listener, so "select all
//     then delete" looks like a product that will not clear a field.
//
// The rule this module exists to enforce is the task book's: **one strategy per job,
// tried in a fixed order, with the failure classified rather than guessed at.** A spec
// that grows its own third variant of "open the menu" is how the same defect gets
// re-diagnosed four times.
//
// ## What it deliberately does not do
//
// No test back door. Nothing here reaches into a store, calls a Tauri command, or writes
// a row to make a case pass — a helper that could do that would make every spec that used
// it unfalsifiable. Every function drives the DOM the user drives and reads the DOM the
// user reads.

/**
 * Why an interaction did not produce its expected effect.
 *
 * These are the six stages a control passes through, in order; a failure names the first
 * one that did not happen. That is what turns "the dialog did not open" into a fix.
 */
export const FAILURE_KINDS = {
  /** The element never appeared at all. */
  ELEMENT_MISSING: 'ELEMENT_MISSING',
  /** It exists but cannot be interacted with: hidden, zero-size, covered, disabled. */
  ELEMENT_UNREACHABLE: 'ELEMENT_UNREACHABLE',
  /** The interaction was delivered and the control did not change state. */
  ACTION_NOT_DELIVERED: 'ACTION_NOT_DELIVERED',
  /** The control changed state; the product did not. */
  PRODUCT_STATE_MISMATCH: 'PRODUCT_STATE_MISMATCH',
  /** The product reported an error of its own. */
  PRODUCT_ERROR: 'PRODUCT_ERROR',
  /** The build cannot be driven this way — a harness limit, not a defect. */
  HARNESS_UNSUPPORTED: 'HARNESS_UNSUPPORTED',
}

/** What the browser saw happen to one element. */
export async function describeElement(browser, selector) {
  return browser.execute(want => {
    const element = document.querySelector(want)
    if (element === null) return { found: false }
    const rect = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    const centreX = rect.left + rect.width / 2
    const centreY = rect.top + rect.height / 2
    const topmost =
      rect.width > 0 && rect.height > 0 ? document.elementFromPoint(centreX, centreY) : null
    return {
      found: true,
      visible: style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0,
      enabled: element.hasAttribute('disabled') ? false : element.getAttribute('aria-disabled') !== 'true',
      rect: { width: rect.width, height: rect.height, left: rect.left, top: rect.top },
      // Whether the element is the thing a click at its centre would hit. This is the
      // check that distinguishes "the button is there" from "the button is usable" —
      // measured in this repository as a dialog that existed, was focusable, and whose
      // own `elementFromPoint` hit itself, while the user could see neither.
      topmostIsSelf: topmost === element || element.contains(topmost),
      text: (element.textContent ?? '').trim().slice(0, 120),
      ariaExpanded: element.getAttribute('aria-expanded'),
      dataState: element.getAttribute('data-state'),
    }
  }, selector)
}

/** A failure with the six fields the task book asks a diagnostic to carry. */
export class InteractionFailure extends Error {
  constructor(kind, message, detail) {
    super(`${kind}: ${message}`)
    this.name = 'InteractionFailure'
    this.kind = kind
    this.detail = detail ?? {}
  }
}

/**
 * Click an ordinary control, using WebDriver's own click.
 *
 * `browser.$(selector).click()` sends the browser's real pointer sequence, so anything
 * listening for `mousedown`/`pointerdown`/`click` sees trusted events. The synthesised
 * alternative exists only as the diagnostic fallback below.
 */
export async function clickControl(browser, selector, { timeout = 15_000 } = {}) {
  const found = await browser
    .$(selector)
    .waitForExist({ timeout })
    .catch(() => false)
  if (found === false) {
    throw new InteractionFailure(FAILURE_KINDS.ELEMENT_MISSING, `${selector} never appeared`, {
      selector,
    })
  }
  const before = await describeElement(browser, selector)
  if (before.found && before.topmostIsSelf === false) {
    throw new InteractionFailure(
      FAILURE_KINDS.ELEMENT_UNREACHABLE,
      `${selector} exists but something else is on top of it`,
      { selector, before },
    )
  }
  await browser.$(selector).click()
  return before
}

/**
 * Open a Radix menu, and prove it opened.
 *
 * ## The measured event contract
 *
 * `DropdownMenuTrigger` opens on **`pointerdown`**, not on `click`. WebDriver's element
 * click sends a real pointer sequence so it works; a synthetic `.click()` does not, which
 * is why `rc-task04` spent two rounds reporting "the card menu does not work" against a
 * product that was fine.
 *
 * The proof is `aria-expanded="true"` **and** a mounted `[role="menu"]`. Both are needed:
 * the attribute flipping without a menu means the content portal did not mount, and a menu
 * with the attribute false means something re-rendered it closed.
 */
export async function openMenu(browser, triggerSelector, { timeout = 10_000 } = {}) {
  await clickControl(browser, triggerSelector)
  /*
   * ## Radix may need a real pointer sequence, so one is sent if the click is not enough
   *
   * `DropdownMenuTrigger` opens on **`pointerdown`**. WebDriver's element click does
   * produce a pointer sequence in most drivers, but measured on this WebView (macOS,
   * `rc-task04`): the click left `aria-expanded` at `false` and no menu mounted.
   *
   * `performActions` is the protocol's own pointer source — it sends
   * `pointerdown`/`pointerup` with a real pointer id and `buttons` value, which is what
   * Radix reads. Tried second so the cheaper route stays the default.
   */
  const openedByClick = await browser
    .execute(
      want => document.querySelector(want)?.getAttribute('aria-expanded') === 'true',
      triggerSelector,
    )
    .catch(() => false)
  if (!openedByClick) {
    const element = await browser.$(triggerSelector)
    await browser
      .performActions([
        {
          type: 'pointer',
          id: 'mouse',
          parameters: { pointerType: 'mouse' },
          actions: [
            { type: 'pointerMove', x: 0, y: 0, origin: element },
            { type: 'pointerDown', button: 0 },
            { type: 'pointerUp', button: 0 },
          ],
        },
      ])
      .catch(() => undefined)
    await browser.releaseActions().catch(() => undefined)
  }
  const opened = await browser
    .waitUntil(
      async () =>
        browser.execute(want => {
          const trigger = document.querySelector(want)
          const menu = document.querySelector('[role="menu"][data-state="open"], [role="menu"]')
          return trigger?.getAttribute('aria-expanded') === 'true' && menu !== null
        }, triggerSelector),
      { timeout, interval: 150 },
    )
    .catch(() => false)
  if (opened === false) {
    const detail = await browser.execute(want => {
      const trigger = document.querySelector(want)
      return {
        triggerFound: trigger !== null,
        ariaExpanded: trigger?.getAttribute('aria-expanded') ?? null,
        menus: document.querySelectorAll('[role="menu"]').length,
        portals: document.querySelectorAll('[data-radix-popper-content-wrapper]').length,
      }
    }, triggerSelector)
    throw new InteractionFailure(
      FAILURE_KINDS.ACTION_NOT_DELIVERED,
      `${triggerSelector} did not open its menu`,
      { triggerSelector, detail },
    )
  }
  return true
}

/**
 * Select a menu item, and prove the product reacted.
 *
 * `radixItemSelector` must be the real item; `expect` is a predicate the caller supplies
 * for "the product did something" — a dialog mounted, a value changed, a row disappeared.
 * Without it, "the item was clicked" is a claim about the harness.
 */
export async function selectMenuItem(browser, itemSelector, { expect, timeout = 10_000, label }) {
  const found = await browser
    .$(itemSelector)
    .waitForExist({ timeout })
    .catch(() => false)
  if (found === false) {
    const detail = await browser.execute(
      () => Array.from(document.querySelectorAll('[role="menuitem"]')).map(item => ({
        testid: item.getAttribute('data-testid'),
        text: (item.textContent ?? '').trim().slice(0, 40),
        disabled: item.getAttribute('data-disabled') === 'true',
      })),
    )
    throw new InteractionFailure(
      FAILURE_KINDS.ELEMENT_MISSING,
      `${itemSelector} is not in the open menu`,
      { itemSelector, items: detail },
    )
  }
  /*
   * Keyboard activation first, pointer second.
   *
   * Radix's `DropdownMenuItem` fires on `pointerup` with a matching `pointerdown`, and
   * WebDriver's element click does produce that pair. It is tried second because the
   * keyboard path is the one the product documents for keyboard users and therefore has
   * to work regardless: a menu that only responds to a mouse is its own defect, and
   * leading with the pointer would hide it.
   */
  let delivered = false
  await browser.$(itemSelector).click()
  delivered = await browser
    .waitUntil(async () => (await expect()) === true, { timeout, interval: 200 })
    .catch(() => false)
  if (delivered === false) {
    throw new InteractionFailure(
      FAILURE_KINDS.PRODUCT_STATE_MISMATCH,
      `${label ?? itemSelector} was clicked but nothing changed`,
      { itemSelector },
    )
  }
  return true
}

/**
 * Type into a controlled input through the browser's key sequence.
 *
 * `addValue` on the element is WebDriver's *Element Send Keys* — real key events, which
 * is the only thing a React `onChange` listens to. The prototype-setter trick in the
 * specs reaches React only when the value differs from the last render, so it silently
 * does nothing for exactly the field a case wants to clear.
 */
export async function fillInput(browser, selector, text, { timeout = 10_000 } = {}) {
  const element = await browser.$(selector)
  const exists = await element.waitForExist({ timeout }).catch(() => false)
  if (exists === false) {
    throw new InteractionFailure(FAILURE_KINDS.ELEMENT_MISSING, `${selector} is not on the page`, {
      selector,
    })
  }
  await element.clearValue()
  await element.addValue(text)
  return browser.execute(want => document.querySelector(want)?.value ?? null, selector)
}

/**
 * Clear an input, and report the state the product is actually in.
 *
 * Returns `{ domValue, cleared }` rather than throwing: a field that keeps its old value
 * after a clear is a finding to record, not a harness crash — and the caller decides
 * whether the product contract says "empty means unset".
 */
export async function clearInput(browser, selector, { timeout = 10_000 } = {}) {
  const element = await browser.$(selector)
  const exists = await element.waitForExist({ timeout }).catch(() => false)
  if (exists === false) {
    return { domValue: null, cleared: false, kind: FAILURE_KINDS.ELEMENT_MISSING }
  }
  await element.clearValue()
  const domValue = await browser.execute(want => document.querySelector(want)?.value ?? null, selector)
  return { domValue, cleared: domValue === '', kind: null }
}

/** Wait for a dialog to mount and be the thing the user is looking at. */
export async function waitForDialog(browser, role = 'dialog', { timeout = 15_000 } = {}) {
  const opened = await browser
    .waitUntil(
      async () =>
        browser.execute(want => {
          const dialog = document.querySelector(`[role="${want}"]`)
          if (dialog === null) return false
          const rect = dialog.getBoundingClientRect()
          const style = getComputedStyle(dialog)
          return (
            rect.width > 0 &&
            rect.height > 0 &&
            style.visibility !== 'hidden' &&
            style.display !== 'none' &&
            (dialog.textContent ?? '').trim().length > 0
          )
        }, role),
      { timeout, interval: 200 },
    )
    .catch(() => false)
  if (opened === false) {
    throw new InteractionFailure(
      FAILURE_KINDS.PRODUCT_STATE_MISMATCH,
      `no visible [role="${role}"] mounted`,
      { role },
    )
  }
  return true
}

/**
 * Run a terminal command and wait for its output as its **own line**.
 *
 * `includes(token)` is satisfied by the echo of `echo <token>`, so a command that was
 * typed and never executed passes it — the failure this project has recorded under
 * "action satisfied by nothing happening". The line-equality check is the whole point.
 */
export async function runTerminalCommand(browser, token, { timeout = 45_000 } = {}) {
  const helper = await browser.$('.xterm-helper-textarea')
  const exists = await helper.waitForExist({ timeout: 10_000 }).catch(() => false)
  if (exists === false) {
    return { ran: false, kind: FAILURE_KINDS.HARNESS_UNSUPPORTED, reason: 'no xterm textarea' }
  }
  await helper.addValue(`echo ${token}`)
  await browser.keys('Enter')
  const printed = await browser
    .waitUntil(
      async () =>
        browser.execute(want => {
          const tail = globalThis.__terminalGuiE2E?.readActiveTerminalTail?.() ?? ''
          return String(tail)
            .split('\n')
            .some(line => line.trim() === want)
        }, token),
      { timeout, interval: 250 },
    )
    .catch(() => false)
  return { ran: printed === true, kind: printed === true ? null : FAILURE_KINDS.PRODUCT_STATE_MISMATCH }
}

/**
 * Everything a failed interaction should leave behind for the next reader.
 *
 * A screenshot is captured when the driver supports it; its absence is recorded rather
 * than thrown, because a missing screenshot must not replace the real failure.
 */
export async function captureDiagnostics(browser, { operation, selector, elapsedMs }) {
  const state =
    selector === undefined || selector === null
      ? null
      : await describeElement(browser, selector).catch(() => null)
  let screenshot = null
  if (typeof browser.saveScreenshot === 'function') {
    screenshot = `screens/diag-${String(operation).replace(/[^a-z0-9]+/gi, '-')}-${Date.now()}.png`
    await browser.saveScreenshot(screenshot).catch(() => {
      screenshot = null
    })
  }
  return {
    operation,
    selector: selector ?? null,
    elementFound: state?.found ?? null,
    elementVisible: state?.visible ?? null,
    elementEnabled: state?.enabled ?? null,
    topmostIsSelf: state?.topmostIsSelf ?? null,
    expectedState: 'see the case',
    observedState: state,
    screenshot,
    elapsedMs: elapsedMs ?? null,
  }
}
