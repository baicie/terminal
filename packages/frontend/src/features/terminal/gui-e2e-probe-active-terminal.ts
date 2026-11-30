/**
 * Which of the registered terminals the user is looking at.
 *
 * ## Why this is its own module
 *
 * It is the part of the GUI probe that was wrong four times, each time differently:
 *
 *   1. the global was assigned outright, so the newest mount won regardless of tab;
 *   2. only `invisible` counted as hidden, while the layout also uses `hidden` for a
 *      pane outside the current split;
 *   3. the installer was called with one argument, so `element` was `undefined` on
 *      every registry entry and the fallback loop skipped all of them, returning the
 *      newest terminal again;
 *   4. `offsetParent === null` looked like a better visibility test but is `null` for
 *      every element under jsdom, which made every terminal look hidden.
 *
 * Each of those produced the same symptom — a spec reading a terminal the user was not
 * looking at — and the same wrong conclusion — "the command never printed". Keeping the
 * rule in one small file with its own tests is what makes the next failure land here
 * rather than being re-diagnosed from scratch.
 */

/** The parts of a terminal this selection needs. */
export interface SelectableTerminal {
  element?: Element
}

/**
 * Whether a node is hidden by the layout.
 *
 * Deliberately **only** the two classes. `offsetParent === null` would be the browser's
 * own answer, but jsdom never lays anything out, so it is `null` for every element — the
 * same predicate would make every terminal look hidden under test and the probe would
 * answer nothing. The classes are what the layout actually sets, and they are observable
 * in both environments.
 */
export function isHiddenByLayout(node: Element): boolean {
  return node.closest('.invisible') !== null || node.closest('.hidden') !== null
}

/**
 * The terminal the user is looking at, given the registry and the live DOM.
 *
 * ## Two pairings, in order of confidence
 *
 * 1. **By position.** `.xterm` nodes appear in mount order, which is registry order, so
 *    when the counts agree position pairs them exactly. This is the path a normally
 *    running app takes.
 * 2. **By the terminal's own element.** When the counts disagree (a tab mid-unmount,
 *    say), an entry that carries `element` can still be checked directly.
 *
 * The last resort returns the newest entry, because returning nothing would make every
 * caller handle a null it cannot act on. That is a deliberate weaker answer, and it is
 * why the two pairings above are tried first.
 */
export function selectActiveTerminal<T extends SelectableTerminal>(
  registry: readonly T[],
  fallback: T,
): T {
  if (registry.length === 0) return fallback
  const nodes = Array.from(document.querySelectorAll('.xterm'))
  if (nodes.length === registry.length) {
    for (let index = registry.length - 1; index >= 0; index -= 1) {
      if (!isHiddenByLayout(nodes[index])) return registry[index]
    }
  }
  for (let index = registry.length - 1; index >= 0; index -= 1) {
    const candidate = registry[index]
    const node = candidate.element
    if (!node || typeof node.closest !== 'function') continue
    if (!isHiddenByLayout(node)) return candidate
  }
  return registry[registry.length - 1]
}
