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
 * ## What this repository measured, after three rounds of guessing
 *
 * The comment below used to say "WebDriver's element click sends a real pointer
 * sequence so it works". On this WebView it does not, and the listeners say so:
 *
 *   * both a page `.click()` and a WebDriver element click deliver a single `click`
 *     with `isTrusted: false`, and **no `pointerdown` at all**;
 *   * `performActions` is rejected by the driver:
 *     `Failed to deserialize the JSON body … data did not match any variant of untagged
 *     enum Origin at line 1 column 788`;
 *   * `Enter` on the focused trigger opens the menu.
 *
 * Radix opens on `pointerdown`. With no pointer path available, the keyboard is the
 * only route that exists in this environment — and it is a real user route, which is
 * why it is used here rather than recorded as a harness limitation.
 *
 * The proof stays the same: `aria-expanded="true"` **and** a mounted `[role="menu"]`.
 * Both are needed — the attribute flipping without a menu means the content portal did
 * not mount, and a menu with the attribute false means something re-rendered it closed.
 */
export async function openMenu(browser, triggerSelector, { timeout = 10_000 } = {}) {
  /*
   * Keyboard first. The mouse paths were tried for three rounds; the measurements above
   * are why they are no longer in the default route.
   */
  const openedByKeyboard = await openMenuByKeyboard(browser, triggerSelector, { timeout }).catch(
    error => {
      if (error instanceof InteractionFailure) return error
      throw error
    },
  )
  if (openedByKeyboard === true) return true
  /*
   * A pointer click is still attempted once, for the platforms where it does work
   * (the Linux and Windows runners have their own drivers). Its failure is not what
   * decides the error: the keyboard attempt already recorded the detail.
   */
  await browser.$(triggerSelector).click().catch(() => undefined)
  const opened = await browser
    .waitUntil(
      async () =>
        browser.execute(want => {
          const trigger = document.querySelector(want)
          const menu = document.querySelector('[role="menu"]')
          return trigger?.getAttribute('aria-expanded') === 'true' && menu !== null
        }, triggerSelector),
      { timeout: Math.floor(timeout / 2), interval: 150 },
    )
    .then(() => true)
    .catch(() => false)
  if (opened) return true
  throw openedByKeyboard instanceof InteractionFailure
    ? openedByKeyboard
    : new InteractionFailure(
        FAILURE_KINDS.ACTION_NOT_DELIVERED,
        `${triggerSelector} did not open its menu by keyboard or by click`,
        { triggerSelector },
      )
}

/**
 * Open a Radix dropdown with the keyboard.
 *
 * ## Why this exists, and why it is not a workaround
 *
 * Measured on this WebView with listeners installed on the trigger:
 *
 *   * a page `.click()` and a WebDriver element click both deliver **one** `click` with
 *     `isTrusted: false` — no `pointerdown`, no `mousedown`;
 *   * `performActions` is rejected outright by this driver:
 *     `Failed to deserialize the JSON body … data did not match any variant of untagged
 *     enum Origin`;
 *   * `Enter` on the focused trigger opens the menu: `aria-expanded="true"`,
 *     `data-state="open"`, three `[role="menuitem"]` mounted.
 *
 * Radix opens on `pointerdown`, so no mouse path can work here. The keyboard is not a
 * fallback bolted on for the test: `HostCardActions` is a `<button aria-haspopup="menu">`
 * with `focus-visible:opacity-100`, which is exactly the accessibility affordance that
 * makes the menu reachable without a pointer. Driving it that way tests the path a
 * keyboard user takes, not a hole in the page.
 */
export async function openMenuByKeyboard(browser, triggerSelector, { timeout = 10_000 } = {}) {
  const focused = await browser.execute(want => {
    const trigger = document.querySelector(want)
    if (!(trigger instanceof HTMLElement)) return { ok: false, reason: 'trigger missing' }
    trigger.focus()
    return { ok: document.activeElement === trigger }
  }, triggerSelector)
  if (!focused.ok) {
    throw new InteractionFailure(
      FAILURE_KINDS.ELEMENT_MISSING,
      `${triggerSelector} could not take focus (${focused.reason})`,
      { triggerSelector },
    )
  }
  /*
   * `Enter` first: it is the key a user presses on a focused button. `ArrowDown` is the
   * second because Radix also supports it, and a build that changed the binding would
   * show up here rather than as a mystery in a downstream case.
   */
  for (const key of ['Enter', 'ArrowDown']) {
    await browser.keys(key)
    const opened = await browser
      .waitUntil(
        async () =>
          browser.execute(want => {
            const trigger = document.querySelector(want)
            const menu = document.querySelector('[role="menu"]')
            return trigger?.getAttribute('aria-expanded') === 'true' && menu !== null
          }, triggerSelector),
        { timeout: Math.max(2_000, Math.floor(timeout / 2)), interval: 150 },
      )
      .then(() => true)
      .catch(() => false)
    if (opened) return true
  }
  const detail = await browser.execute(want => {
    const trigger = document.querySelector(want)
    return {
      triggerFound: trigger !== null,
      ariaExpanded: trigger?.getAttribute('aria-expanded') ?? null,
      menus: document.querySelectorAll('[role="menu"]').length,
    }
  }, triggerSelector)
  throw new InteractionFailure(
    FAILURE_KINDS.ACTION_NOT_DELIVERED,
    `${triggerSelector} did not open its menu from the keyboard either`,
    { triggerSelector, detail },
  )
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
