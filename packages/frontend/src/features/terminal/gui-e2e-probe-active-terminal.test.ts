// The active-terminal rule, tested directly rather than only through the probe.
//
// ## Why it has its own tests now
//
// This rule was wrong four different ways, and every one of them produced the same
// symptom — a spec reading a terminal the user was not looking at — and the same wrong
// conclusion, "the command never printed". The probe's own tests exercised it through
// `readActiveTerminalTail`, which meant a failure there could equally have been a
// buffer-shape problem.
//
// These cases call `selectActiveTerminal` itself, so a regression names the rule.

import { afterEach, describe, expect, it } from 'vitest'
import {
  isHiddenByLayout,
  observeRenderer,
  selectActiveTerminal,
  type SelectableTerminal,
} from './gui-e2e-probe-active-terminal'

/** A terminal stand-in carrying only what the selection reads. */
function entry(element?: Element): SelectableTerminal {
  return element === undefined ? {} : { element }
}

/** Append a `.xterm` node under an optional hiding class. */
function mount({
  hiddenBy = null,
}: { hiddenBy?: string | null } = {}): Element {
  const wrapper = document.createElement('div')
  if (hiddenBy !== null) wrapper.className = hiddenBy
  const node = document.createElement('div')
  node.className = 'xterm'
  wrapper.appendChild(node)
  document.body.appendChild(wrapper)
  return node
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('isHiddenByLayout', () => {
  it('counts both hiding classes the layout uses', () => {
    /*
     * `terminal-workbench.tsx` uses `invisible` for an inactive tab and `hidden` for a
     * tab outside the current split. Checking only the first was one of the four bugs.
     */
    expect(isHiddenByLayout(mount({ hiddenBy: 'invisible' }))).toBe(true)
    expect(isHiddenByLayout(mount({ hiddenBy: 'hidden' }))).toBe(true)
    expect(isHiddenByLayout(mount())).toBe(false)
  })
})

describe('selectActiveTerminal', () => {
  it('pairs by position when the counts agree', () => {
    const visible = mount()
    const hidden = mount({ hiddenBy: 'invisible' })
    // Registry order matches mount order; the hidden one is registered last.
    const registry = [entry(visible), entry(hidden)]
    expect(selectActiveTerminal(registry, registry[0])).toBe(registry[0])
  })

  it('selects by visibility when no entry carries an element', () => {
    /*
     * The product calls `installGuiE2EProbe(term)` with one argument, so every entry has
     * `element: undefined`. The positional pairing is the only thing that can answer —
     * and the first version of the fallback returned the newest entry instead.
     */
    mount()
    mount({ hiddenBy: 'invisible' })
    const registry = [entry(), entry()]
    expect(selectActiveTerminal(registry, registry[0])).toBe(registry[0])
  })

  it('skips a hidden entry when the counts disagree', () => {
    // An extra `.xterm` in the DOM (a tab mid-unmount) breaks positional pairing; the
    // per-entry element check is what remains.
    const hiddenNode = mount({ hiddenBy: 'hidden' })
    mount()
    mount()
    const registry = [entry(hiddenNode), entry()]
    expect(selectActiveTerminal(registry, registry[0])).toBe(registry[1])
  })

  it('returns the fallback for an empty registry', () => {
    const fallback = entry()
    expect(selectActiveTerminal([], fallback)).toBe(fallback)
  })

  it('returns the newest entry when nothing is visible', () => {
    /*
     * Deliberately weaker than throwing: every caller would have to handle a null it
     * cannot act on. Recorded here so the behaviour is a decision rather than an accident.
     */
    mount({ hiddenBy: 'invisible' })
    mount({ hiddenBy: 'invisible' })
    const registry = [entry(), entry()]
    expect(selectActiveTerminal(registry, registry[0])).toBe(registry[1])
  })
})

describe('observeRenderer reports what xterm knows, not what the DOM shows', () => {
  it('reports a terminal that has a renderer', () => {
    /*
     * The distinction this function exists for: a blank screen with `hasRenderer: true`
     * means the DOM was removed after creation, while `false` means the renderer never
     * existed. Those are different defects and the DOM cannot tell them apart.
     */
    const observation = observeRenderer({
      _renderService: {
        hasRenderer: () => true,
        _renderer: { value: { constructor: { name: 'DomRenderer' } } },
      },
    })
    expect(observation.supported).toBe(true)
    expect(observation.hasRenderer).toBe(true)
    expect(observation.rendererType).toBe('DomRenderer')
    expect(observation.state).toBe('unsupported')
  })

  it('reports a terminal with no renderer', () => {
    // The measured SSH shape: a terminal holding 43 buffered lines and no renderer.
    const observation = observeRenderer({
      _renderService: { hasRenderer: () => false, _renderer: { value: null } },
    })
    expect(observation.supported).toBe(true)
    expect(observation.hasRenderer).toBe(false)
    expect(observation.rendererType).toBeNull()
    expect(observation.state).toBe('initializing')
  })

  it('reports unsupported rather than throwing when the fields move', () => {
    /*
     * These are private fields. A future xterm that renames them must turn this into a
     * stated "unsupported" rather than an exception inside a diagnostic — the whole point
     * of the probe is to keep recording when the thing it measures changes shape.
     */
    expect(observeRenderer({}).supported).toBe(false)
    expect(observeRenderer({ _renderService: null }).supported).toBe(false)
  })

  it('survives a getter that throws', () => {
    const hostile = {
      get _renderService() {
        throw new Error('boom')
      },
    }
    const observation = observeRenderer(hostile)
    expect(observation.supported).toBe(false)
    expect(observation.reason).toContain('boom')
  })
})
