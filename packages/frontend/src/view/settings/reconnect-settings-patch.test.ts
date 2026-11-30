// `reconnectRemoveKeys` has two independent sources, and each must stand alone.
//
// ## Why the redundancy exists
//
// "Clearing the field restores the shipped default" needs the key **removed**, not
// rewritten, and the settings page has two ways to know a key should go:
//
//   1. the explicit `cleared` event the control emits the moment the user empties it;
//   2. the draft no longer holding the key at save time.
//
// The second was added because the first was measured not to fire on the real WebView
// while the same code passes in jsdom. Either alone is sufficient, which is the point of
// the redundancy — and also why a mutation to one source does not make the wiring test
// fail: the other still reports the key.
//
// That is correct behaviour for the product and useless as a test. So the sources are
// asserted separately here: each must remove the key on its own, and neither may remove a
// key the user actually set.

import { describe, expect, it } from 'vitest'
import {
  CONNECTION_DEFAULTS_KEYS,
  reconnectRemoveKeys,
  reconnectSettingsPatch,
  applyReconnectPatch,
} from './reconnect-settings-patch'

describe('RC TASK 15 — either removal source is sufficient on its own', () => {
  it('removes a key the caller reported as cleared, even when the draft still holds it', () => {
    // Source 1 alone: the draft says 9, the event says "the user cleared this".
    const settings = { reconnectMaxAttempts: 9, reconnectBaseDelayMs: 4000 }
    expect(reconnectRemoveKeys(settings, ['reconnectMaxAttempts'])).toEqual([
      'reconnectMaxAttempts',
    ])
  })

  it('removes a key the draft no longer holds, even when no event was reported', () => {
    // Source 2 alone: no cleared events at all, the draft simply lost the key.
    const settings = { reconnectBaseDelayMs: 4000 }
    expect(reconnectRemoveKeys(settings, [])).toEqual(['reconnectMaxAttempts'])
  })

  it('removes both when both are absent and both were reported', () => {
    expect(reconnectRemoveKeys({}, ['reconnectMaxAttempts', 'reconnectBaseDelayMs'])).toEqual(
      [...CONNECTION_DEFAULTS_KEYS],
    )
  })

  it('removes nothing when both keys hold values and nothing was reported', () => {
    const settings = { reconnectMaxAttempts: 3, reconnectBaseDelayMs: 250 }
    expect(reconnectRemoveKeys(settings, [])).toEqual([])
  })

  it('only ever names the two reconnect keys', () => {
    /*
     * A wide `cleared` list must not be passed through: the save call removes whatever
     * this returns, so an unrelated key arriving here would delete a setting.
     *
     * Both reconnect keys come back because the draft holds neither — the point under
     * test is that `fontSize` and `theme` do **not**, even though they were reported.
     */
    const settings = { fontSize: 14 }
    const keys = reconnectRemoveKeys(settings, ['fontSize', 'theme', 'reconnectMaxAttempts'])
    expect(keys).toEqual(['reconnectBaseDelayMs', 'reconnectMaxAttempts'])
    expect(keys).not.toContain('fontSize')
    expect(keys).not.toContain('theme')
  })
})

describe('RC TASK 15 — the patch removes rather than zeroes', () => {
  it('deletes the key when the value is undefined', () => {
    const applied = applyReconnectPatch(
      { reconnectMaxAttempts: 9, reconnectBaseDelayMs: 4000 },
      { reconnectMaxAttempts: undefined },
    )
    expect('reconnectMaxAttempts' in applied).toBe(false)
    // The other field is untouched: resetting one must not reset the other.
    expect(applied.reconnectBaseDelayMs).toBe(4000)
  })

  it('keeps a real number, including one that equals the default', () => {
    /*
     * A user who types `5` has chosen 5. Treating that as "unset" would look identical in
     * the UI and behave differently when the shipped default changes — which is exactly
     * the confusion the storage contract exists to avoid.
     */
    const applied = applyReconnectPatch<Record<string, unknown>>(
      {},
      { reconnectMaxAttempts: 5 },
    )
    expect(applied.reconnectMaxAttempts).toBe(5)
  })

  it('writes undefined through the patch, not a sentinel value', () => {
    // `0` would read as "one attempt, never retry"; the patch must not invent it.
    const patch = reconnectSettingsPatch('reconnectMaxAttempts', undefined)
    expect(patch.reconnectMaxAttempts).toBeUndefined()
  })
})
