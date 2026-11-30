/**
 * DDQ16 — what a reconnect field may write, and what clearing one means.
 *
 * ## Why this is not two lines inside the component
 *
 * "Clearing the field restores the shipped default" is a storage decision, and the two
 * ways to get it wrong are both silent:
 *
 *   * write `undefined` through `{...settings, key: undefined}` — `JSON.stringify` drops
 *     the key, so it happens to work, but only because of how the settings blob is
 *     serialised. Nothing says that, and a later move to a column-per-field would keep
 *     the old value with no test noticing.
 *   * write `0` for "unset" — the ladder reads `maxAttempts` directly and 0 means "one
 *     attempt, never retry".
 *
 * So the conversion is explicit here and asserted directly.
 */

import { useRef } from 'react'

/** The shipped backoff, mirrored from `resolveReconnectPolicy`'s fallback. */
export const DEFAULT_RECONNECT_BASE_DELAY_MS = 500
/** The shipped attempt count, mirrored from `resolveReconnectPolicy`'s fallback. */
export const DEFAULT_RECONNECT_MAX_ATTEMPTS = 5

/**
 * What a text field says, as a stored value.
 *
 * Empty, non-numeric and non-positive input all become `undefined` — "not chosen" — which
 * is the only value the storage layer reads as "use the default". A partially typed
 * number (`"1"` on the way to `"10"`) is a real number and is kept; the policy is not
 * applied until the user saves.
 */
export function parseReconnectField(text: string): number | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined
  return Math.trunc(parsed)
}

type ReconnectKey = 'reconnectBaseDelayMs' | 'reconnectMaxAttempts'

/**
 * The patch a field produces, with `undefined` meaning **remove the key**.
 *
 * The settings page merges this into its draft and then writes the whole object through
 * `saveAppSettings`, which `JSON.stringify`s it — so `undefined` really does leave the
 * stored blob without the key, and the next startup resolves the default. Spelled out
 * here because "it happens to be dropped" is not a property anyone should have to know.
 */
export function reconnectSettingsPatch(
  key: ReconnectKey,
  value: number | undefined,
): Partial<Record<ReconnectKey, number>> {
  if (value === undefined) return { [key]: undefined }
  return { [key]: value }
}

/** A settings object with a reconnect patch applied; `undefined` removes the key. */
export function applyReconnectPatch<T extends object>(
  current: T,
  patch: Partial<Record<ReconnectKey, number>>,
): T {
  const next = { ...current } as T & Partial<Record<ReconnectKey, number>>
  for (const key of ['reconnectBaseDelayMs', 'reconnectMaxAttempts'] as const) {
    if (!(key in patch)) continue
    if (patch[key] === undefined) delete next[key]
    else next[key] = patch[key]
  }
  return next
}

/**
 * The settings page's reconnect draft state: apply a patch, and remember what was cleared.
 *
 * ## Why this is a hook and not four lines in the page
 *
 * The page was at its 300-line limit, and this state has a rule worth stating on its own:
 * a cleared field means "remove the key so the shipped default applies", and a merge over
 * the stored row cannot express that. The removal therefore has to be remembered from the
 * moment the user clears the field until the save — two events that a plain `useState`
 * cannot connect.
 */
export function useReconnectDraft<TSettings extends object>(
  setSettings: (update: (current: TSettings | null) => TSettings | null) => void,
): {
  apply: (patch: Partial<Record<ReconnectKey, number>>, cleared?: readonly string[]) => void
  removedKeys: () => string[]
  resetRemoved: () => void
} {
  const removed = useRef<Set<string>>(new Set())
  return {
    apply(patch, cleared = []) {
      for (const key of cleared) removed.current.add(key)
      for (const [key, value] of Object.entries(patch)) {
        if (value !== undefined) removed.current.delete(key)
      }
      setSettings(current =>
        current === null ? current : applyReconnectPatch(current, patch),
      )
    },
    removedKeys() {
      return [...removed.current]
    },
    resetRemoved() {
      removed.current.clear()
    },
  }
}

/** Keys whose absence means "use the shipped default". */
export const CONNECTION_DEFAULTS_KEYS = [
  'reconnectBaseDelayMs',
  'reconnectMaxAttempts',
] as const

/**
 * The `removeKeys` a reconnect save needs.
 *
 * Two independent sources, because one of them was measured not to fire on the real
 * WebView while the same code passes in jsdom: the explicit cleared-key events, and the
 * draft simply no longer holding the key. Either is sufficient.
 */
export function reconnectRemoveKeys(
  settings: object,
  removedKeys: readonly string[],
): string[] {
  const record = settings as Record<string, unknown>
  /*
   * Filtered to `CONNECTION_DEFAULTS_KEYS` on **both** sources, not just the draft.
   *
   * The `removedKeys` list arrives from the control's own events and today only ever
   * carries these two names — but the save call removes whatever this returns, so a
   * future caller passing the page's whole cleared-set would delete unrelated settings.
   * The mistake would be silent and would look like "saving the page reset my font size".
   */
  return CONNECTION_DEFAULTS_KEYS.filter(
    key => removedKeys.includes(key) || record[key] === undefined,
  )
}
