/**
 * The renderer lifecycle refuses the transitions that produced real defects.
 *
 * ## The two measured failures this models
 *
 *  1. **A disposed terminal asked to recover.** `WebglAddon`'s own restore is guarded by
 *     `if (this._terminal._core._store._isDisposed) return`, so routing around it means
 *     writing a renderer into a terminal that cannot use one.
 *  2. **A previous terminal's context-loss callback disposing the current addon.** The
 *     hook compared only the addon instance; after a rebind the instance check passed and
 *     the old terminal's callback tore down the new one's renderer.
 *
 * Both are states the machine cannot enter, which is the point of having it.
 */
import { describe, expect, it, vi } from 'vitest'

import { RENDERER_STATES, createRendererLifecycle } from './renderer-lifecycle'

describe('the renderer lifecycle', () => {
  it('walks the happy path from DOM to WebGL', () => {
    const machine = createRendererLifecycle()
    expect(machine.state).toBe('DOM_READY')
    expect(machine.transition('WEBGL_INITIALIZING', { reason: 'install' }).ok).toBe(true)
    expect(machine.transition('WEBGL_READY', { reason: 'addon installed' }).ok).toBe(true)
    expect(machine.state).toBe('WEBGL_READY')
  })

  it('falls back on an initialisation failure', () => {
    const machine = createRendererLifecycle()
    machine.transition('WEBGL_INITIALIZING')
    machine.transition('WEBGL_FAILED', { reason: 'WebGL2 not supported' })
    machine.transition('FALLING_BACK')
    machine.transition('DOM_READY')
    expect(machine.state).toBe('DOM_READY')
    // Every step it took, in order — a reader can see it really went through FALLING_BACK
    // rather than jumping straight back to DOM.
    expect(machine.history.map(step => step.to)).toEqual([
      'WEBGL_INITIALIZING',
      'WEBGL_FAILED',
      'FALLING_BACK',
      'DOM_READY',
    ])
  })

  it('falls back on context loss', () => {
    const machine = createRendererLifecycle()
    machine.transition('WEBGL_INITIALIZING')
    machine.transition('WEBGL_READY')
    expect(machine.transition('FALLING_BACK', { reason: 'context lost' }).ok).toBe(true)
    expect(machine.transition('DOM_READY').ok).toBe(true)
  })

  it('refuses to recover a disposed terminal', () => {
    /*
     * The measured defect shape: after disposal, a recovery attempt creates a renderer for
     * a terminal that cannot paint. The machine has no edge out of DISPOSED at all.
     */
    const machine = createRendererLifecycle()
    machine.transition('WEBGL_INITIALIZING')
    machine.transition('WEBGL_READY')
    machine.transition('DISPOSED', { reason: 'terminal closed' })
    for (const state of RENDERER_STATES) {
      if (state === 'DISPOSED') continue
      const result = machine.transition(state)
      expect(result.ok, `DISPOSED → ${state} must be refused`).toBe(false)
    }
    expect(machine.state).toBe('DISPOSED')
    expect(machine.isDisposed).toBe(true)
  })

  it('refuses an initialisation that never fell back from a failed install', () => {
    // WEBGL_FAILED → WEBGL_READY is not a route: a failed install has to go back through
    // FALLING_BACK so the DOM renderer is put in place first.
    const machine = createRendererLifecycle()
    machine.transition('WEBGL_INITIALIZING')
    machine.transition('WEBGL_FAILED')
    expect(machine.transition('WEBGL_READY').ok).toBe(false)
  })

  it('ignores a callback from a previous terminal generation', () => {
    /*
     * The second measured defect: a stale context-loss handler tearing down the current
     * addon. A stale transition is reported as stale, not as a refusal — it is expected
     * after a rebind, and conflating the two would make the log unreadable.
     */
    const machine = createRendererLifecycle({ generation: 1 })
    machine.transition('WEBGL_INITIALIZING')
    machine.transition('WEBGL_READY')
    machine.rebind(2)
    const stale = machine.transition('FALLING_BACK', { generation: 1, reason: 'old context lost' })
    expect(stale).toMatchObject({ ok: false, stale: true })
    expect(machine.state).toBe('DOM_READY')
  })

  it('a rebind puts a new terminal back at DOM_READY regardless of the old state', () => {
    const machine = createRendererLifecycle({ generation: 1 })
    machine.transition('WEBGL_INITIALIZING')
    machine.transition('WEBGL_READY')
    machine.rebind(2)
    expect(machine.state).toBe('DOM_READY')
    expect(machine.generation).toBe(2)
    expect(machine.canAttemptWebgl()).toBe(true)
  })

  it('reports every transition it actually took', () => {
    /*
     * The evidence record needs this: "WebGL failed and we fell back" and "WebGL was never
     * attempted" have to be distinguishable from the artifact, not from a log line.
     */
    const onChange = vi.fn()
    const machine = createRendererLifecycle({ onChange })
    machine.transition('WEBGL_INITIALIZING', { reason: 'install' })
    machine.transition('WEBGL_FAILED', { reason: 'no context' })
    machine.transition('WEBGL_READY') // refused
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(machine.history.map(h => h.to)).toEqual(['WEBGL_INITIALIZING', 'WEBGL_FAILED'])
    expect(machine.history[1].reason).toBe('no context')
  })

  it('bounds recovery to the states a live terminal can start one from', () => {
    const machine = createRendererLifecycle()
    expect(machine.canAttemptWebgl()).toBe(true)
    machine.transition('WEBGL_INITIALIZING')
    expect(machine.canAttemptWebgl()).toBe(false)
    machine.transition('WEBGL_READY')
    expect(machine.canAttemptWebgl()).toBe(false)
    machine.transition('FALLING_BACK')
    expect(machine.canAttemptWebgl()).toBe(true)
  })
})
