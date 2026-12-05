/**
 * Reading the `credential_ref` column.
 *
 * Its own module because "what does this pointer mean" is a different question from
 * "how do I resolve a connection", and because the answer has three outcomes, not
 * two — a distinction the whole security boundary depends on:
 *
 * - empty: this host stores nothing (agent auth, or a prompt at connect time);
 * - usable: a reference this build can follow;
 * - damaged: something is stored and this build cannot name it.
 *
 * Collapsing the third into the first is how a corrupt pointer becomes an empty
 * password and a login failure that describes nothing.
 */

import type { CredentialKind, CredentialRef } from './credential-boundary'
import {
  isImplementedProvider,
  isKnownProvider,
} from './credential-provider-ids'

/** The row types that can own a credential. */
export type CredentialResourceType = 'host' | 'ssh-key' | 'model'

/** Format of the historical Vault rows: no `formatVersion` field. */
export const LEGACY_REF_FORMAT_VERSION = 1

/** Highest reference format this build understands. */
export const CURRENT_REF_FORMAT_VERSION = 2

/**
 * Why a stored reference could not be used.
 *
 * These are *different states*, and collapsing them is how a broken pointer gets
 * read as "this host stores nothing" — after which the connection goes out with an
 * empty password and the user sees an authentication failure instead of the real
 * problem. See `docs/phase10/10-credential-boundary-adr.md` §4.
 */
export type CredentialRefProblem =
  /** An id no build has ever written. */
  | { kind: 'unknown-provider', provider: string }
  /**
   * A provider id this product knows, but this build did not compile in.
   *
   * Distinct from `unknown-provider`: the id is real, so the recovery is "use the
   * build that supports it / re-bind", not "this data is garbage".
   */
  | { kind: 'provider-unavailable', provider: string }
  /** A reference format written by a newer build. */
  | { kind: 'unsupported-format', formatVersion: number }
  /** A version this build does not understand (written by a newer build). */
  | { kind: 'unsupported-version', version: number }
  /** Valid JSON, but not a credential reference. */
  | { kind: 'malformed', detail: string }
  /** The kinds list is empty although a reference exists. */
  | { kind: 'empty-kinds' }
  /** A kind the owning row type cannot store. */
  | {
      kind: 'kind-not-allowed'
      credentialKind: string
      resourceType: CredentialResourceType
    }

export type CredentialRefParse =
  | { ok: true; ref: CredentialRef | null, problem: null }
  | { ok: false; ref: null, problem: CredentialRefProblem }

/**
 * Parse the `credential_ref` column.
 *
 * Returns three outcomes rather than two, because "no credential" and "a credential
 * I cannot read" must not be the same value:
 *
 * - `ok: true, ref: null` — the column is empty. The host stores nothing.
 * - `ok: true, ref: …` — a usable reference.
 * - `ok: false, problem: …` — something is there and it is not usable. The caller
 *   must surface this; connecting with an empty password would hide it.
 *
 * A reference written by a *newer* build (a version above `MAX_SUPPORTED_VERSION`)
 * is refused rather than guessed at: reading it with the wrong key layout would
 * report "the vault holds none", which reads as data loss.
 *
 * The ceiling is a real number, not `Number.MAX_SAFE_INTEGER`. With the latter the
 * check could never fire — every value that reaches it is already a safe integer —
 * so the `unsupported-version` branch was unreachable and the promise it documents
 * was untested. The value is generous enough that this build will never write it:
 * versions increment once per credential change on one device.
 */
export const MAX_SUPPORTED_VERSION = 1_000_000_000

const ALLOWED_KINDS: Record<
  CredentialResourceType,
  readonly CredentialKind[]
> = {
  host: ['password', 'privateKey', 'passphrase'],
  'ssh-key': ['privateKey', 'passphrase'],
  // An API key is stored under the existing `password` kind; the model profile's
  // separate parser has always required it.
  model: ['password'],
}

const CREDENTIAL_KINDS: readonly CredentialKind[] = [
  'password',
  'privateKey',
  'passphrase',
]

export function parseCredentialRef(
  raw: unknown,
  resourceType?: CredentialResourceType,
): CredentialRefParse {
  if (
    raw === null ||
    raw === undefined ||
    raw === '' ||
    (typeof raw === 'string' && raw.trim() === '')
  ) {
    return { ok: true, ref: null, problem: null }
  }
  let parsed: unknown
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw)
    } catch {
      return {
        ok: false,
        ref: null,
        problem: { kind: 'malformed', detail: 'the stored reference is not valid JSON' },
      }
    }
  } else {
    parsed = raw
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      ref: null,
      problem: { kind: 'malformed', detail: 'the stored reference is not an object' },
    }
  }
  const record = parsed as {
    formatVersion?: unknown
    kinds?: unknown
    provider?: unknown
    version?: unknown
  }
  const formatVersion =
    record.formatVersion === undefined || record.formatVersion === null
      ? LEGACY_REF_FORMAT_VERSION
      : record.formatVersion
  if (
    typeof formatVersion !== 'number' ||
    !Number.isSafeInteger(formatVersion) ||
    formatVersion < 1
  ) {
    return {
      ok: false,
      ref: null,
      problem: {
        kind: 'malformed',
        detail: 'the stored reference has an invalid formatVersion',
      },
    }
  }
  if (formatVersion > CURRENT_REF_FORMAT_VERSION) {
    return {
      ok: false,
      ref: null,
      problem: { kind: 'unsupported-format', formatVersion },
    }
  }
  if (typeof record.provider !== 'string' || record.provider === '') {
    return {
      ok: false,
      ref: null,
      problem: { kind: 'malformed', detail: 'the stored reference names no provider' },
    }
  }
  if (!isKnownProvider(record.provider)) {
    return {
      ok: false,
      ref: null,
      problem: { kind: 'unknown-provider', provider: record.provider },
    }
  }
  if (!isImplementedProvider(record.provider)) {
    // The id is real; this build simply did not compile that adapter. It is still a
    // credential the user stored, so it must not read as "nothing stored".
    return {
      ok: false,
      ref: null,
      problem: { kind: 'provider-unavailable', provider: record.provider },
    }
  }
  // This build only implements format 1 Vault rows. A format 2 Vault row would
  // name different key layout, so guessing would read the wrong entry.
  if (formatVersion !== LEGACY_REF_FORMAT_VERSION) {
    return {
      ok: false,
      ref: null,
      problem: { kind: 'unsupported-format', formatVersion },
    }
  }
  if (!Array.isArray(record.kinds)) {
    return {
      ok: false,
      ref: null,
      problem: { kind: 'malformed', detail: 'the stored reference has no kinds list' },
    }
  }
  const parsedKinds: CredentialKind[] = []
  for (const kind of record.kinds) {
    if (
      typeof kind !== 'string' ||
      !CREDENTIAL_KINDS.includes(kind as CredentialKind)
    ) {
      return {
        ok: false,
        ref: null,
        problem: {
          kind: 'malformed',
          detail: 'the stored reference names an unknown kind',
        },
      }
    }
    const credentialKind = kind as CredentialKind
    if (
      resourceType !== undefined &&
      !ALLOWED_KINDS[resourceType].includes(credentialKind)
    ) {
      return {
        ok: false,
        ref: null,
        problem: {
          kind: 'kind-not-allowed',
          credentialKind,
          resourceType,
        },
      }
    }
    if (!parsedKinds.includes(credentialKind)) parsedKinds.push(credentialKind)
  }
  const kinds = parsedKinds
  if (kinds.length === 0) {
    // An empty reference is a contradictory record: it claims a stored credential
    // and names none. Treating it as "nothing" would hide a write bug.
    return { ok: false, ref: null, problem: { kind: 'empty-kinds' } }
  }
  if (record.version === undefined || record.version === null) {
    // A reference from before versions existed. Its secrets are under the
    // unversioned keys, and `LEGACY_VERSION` is how every reader finds them.
    return { ok: true, ref: { kinds, provider: 'vault' }, problem: null }
  }
  if (
    typeof record.version !== 'number'
    || !Number.isSafeInteger(record.version)
    || record.version < 0
  ) {
    return {
      ok: false,
      ref: null,
      problem: { kind: 'malformed', detail: 'the stored reference has an invalid version' },
    }
  }
  if (record.version > MAX_SUPPORTED_VERSION) {
    return {
      ok: false,
      ref: null,
      problem: { kind: 'unsupported-version', version: record.version },
    }
  }
  return { ok: true, ref: { kinds, provider: 'vault', version: record.version }, problem: null }
}

