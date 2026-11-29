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
