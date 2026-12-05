/**
 * Field whitelists for the plain JSON export.
 *
 * The export used to be `SELECT *` + `JSON.stringify`, so any secret column - and
 * any secret column added later - went straight into the file. A whitelist is the
 * only form that stays safe when the schema grows: an unknown column is simply not
 * copied, instead of being copied and then hopefully redacted.
 *
 * What is kept is what a restore needs: identity, addressing, groupings and the
 * *reference* to a credential. What is dropped is anything that would let the file
 * authenticate on its own.
 */

import { MAX_SUPPORTED_VERSION, parseCredentialRef } from './credential-ref'
import type { CredentialKind, CredentialRef } from './credential-boundary'
import type { ProviderId } from './credential-provider-ids'

/** A host as it appears in an export: metadata and a credential pointer only. */
export interface ExportedHost {
  id: string
  name: string
  hostname: string
  port: number
  username: string
  auth_type: string
  /** Public material; a certificate identifies, it does not authenticate. */
  certificate: string | null
  group_id: string | null
  is_favorite: number
  color: string | null
  tags: string | null
  port_forwards: string | null
  startup_command: string | null
  environment: string | null
  jump_host_id: string | null
  jump_host_auth_type: string | null
  agent_forwarding: number
  shell_integration: string | null
  /**
   * DDQ15 — the OpenSSH `IdentityFile` path, when the host came from an import.
   *
   * It used to be dropped, and that made the export a lossy round trip in the one
   * way that is invisible: a host imported from `~/.ssh/config` has **no credential
   * and no key material** — its whole authentication story is this path. After
   * export → import it had neither, so it could not connect and did not appear in
   * the rebind report either (that report is keyed on `credential_ref`, which such
   * a host does not have).
   *
   * It is a path, not a secret: the app never reads it implicitly (see
   * `session-credentials.ts`), and the import wizard asks the user to resolve it.
   */
  identity_file_path: string | null
  created_at: number
  updated_at: number
  /**
   * Which secrets the source device had stored, and where. It is deliberately a
   * description, not a value: the vault is per-device, so the target must rebind
   * the secret itself. See docs/phase10/08-credential-single-write-path-adr.md §6.
   */
  credential_ref: CredentialRef | null
}

const HOST_FIELDS = [
  'id',
  'name',
  'hostname',
  'port',
  'username',
  'auth_type',
  'certificate',
  'group_id',
  'is_favorite',
  'color',
  'tags',
  'port_forwards',
  'startup_command',
  'environment',
  'jump_host_id',
  'jump_host_auth_type',
  'agent_forwarding',
  'shell_integration',
  // DDQ15 — without it an imported host round-trips into one that cannot connect.
  'identity_file_path',
  'created_at',
  'updated_at',
] as const

/** Columns that must never reach an export, listed so a reviewer can see them. */
export const HOST_SECRET_FIELDS = ['password', 'private_key', 'passphrase'] as const
export const SSH_KEY_SECRET_FIELDS = ['private_key', 'passphrase'] as const

const SYSTEM_PROVIDERS = new Set<ProviderId>([
  'system-keychain',
  'windows-credential-manager',
  'secret-service',
])

const EXPORTABLE_KINDS: Record<
  'host' | 'ssh-key',
  readonly CredentialKind[]
> = {
  host: ['password', 'privateKey', 'passphrase'],
  'ssh-key': ['privateKey', 'passphrase'],
}

/**
 * The reference to write into an export, or `null` when the host stores none.
 *
 * Uses the same parser as the read path — one implementation, so the file can never
 * describe a reference this build would not accept.
 *
 * ## Why an unreadable reference stops the export
 *
 * Writing `null` would hide the difference between "never stored" and "stored one
 * this build cannot read"; the latter must stop the export so a backup never
 * under-describes its source.
 * So a reference that exists but does not parse aborts the export and names the
 * row. `null` is reserved for the one case where it is true: nothing was stored.
 */
export class ExportIntegrityError extends Error {
  constructor(
    readonly hostId: string,
    readonly reason: string,
    readonly kind: 'host' | 'ssh-key',
    /** For an unknown provider, which one. It is a name, not a secret. */
    readonly provider?: string,
  ) {
    // `reason` is the parser's own problem kind, never the reference text: the
    // column holds metadata today, and echoing raw JSON into an error message is
    // how a future field becomes a leak.
    super(
      `The ${kind} "${hostId}" has a stored credential this build cannot read ` +
        `(${provider === undefined ? reason : `${reason}: ${provider}`}). ` +
        'Export aborted so the backup does not describe the host as having no ' +
        'credential. Re-save that credential, or remove it, then export again.',
    )
    this.name = 'ExportIntegrityError'
  }
}

/**
 * A system-provider reference as it may appear in a portable export.
 *
 * The source device's `profileId` is stripped: it identifies one installation and
 * cannot be used by another. What remains is a hint — provider, generation and
 * kinds — that lets the target say "this row had a keychain credential, bind it
 * again here" without making the reference consumable.
 *
 * `undefined` means "not a system reference"; the caller then uses the ordinary
 * Vault parser.
 */
function readSystemRef(
  raw: unknown,
  id: string,
  kind: 'host' | 'ssh-key',
): CredentialRef | undefined {
  let parsed: unknown = raw
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw)
    } catch {
      return undefined
    }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return undefined
  }
  const record = parsed as Record<string, unknown>
  if (
    typeof record.provider !== 'string'
    || !SYSTEM_PROVIDERS.has(record.provider as ProviderId)
  ) {
    return undefined
  }
  const provider = record.provider as ProviderId
  if (record.formatVersion !== 2) {
    throw new ExportIntegrityError(id, 'unsupported-format', kind, provider)
  }
  if (typeof record.profileId !== 'string' || record.profileId.trim() === '') {
    throw new ExportIntegrityError(id, 'malformed', kind, provider)
  }
  if (
    typeof record.version !== 'number'
    || !Number.isSafeInteger(record.version)
    || record.version < 0
    || record.version > MAX_SUPPORTED_VERSION
  ) {
    throw new ExportIntegrityError(id, 'unsupported-version', kind, provider)
  }
  if (!Array.isArray(record.kinds) || record.kinds.length === 0) {
    throw new ExportIntegrityError(id, 'malformed', kind, provider)
  }
  const kinds: CredentialKind[] = []
  for (const value of record.kinds) {
    if (
      typeof value !== 'string'
      || !EXPORTABLE_KINDS[kind].includes(value as CredentialKind)
    ) {
      throw new ExportIntegrityError(id, 'malformed', kind, provider)
    }
    const credentialKind = value as CredentialKind
    if (!kinds.includes(credentialKind)) kinds.push(credentialKind)
  }
  return { kinds, provider, version: record.version }
}

function readRef(
  raw: unknown,
  id: string,
  kind: 'host' | 'ssh-key',
): CredentialRef | null {
  // Absent means nothing was stored. That is a fact, and it exports as `null`.
  if (raw === null || raw === undefined || raw === '') return null
  const system = readSystemRef(raw, id, kind)
  if (system !== undefined) return system
  const parsed = parseCredentialRef(raw, kind)
  if (!parsed.ok) {
    const problem = parsed.problem
    throw new ExportIntegrityError(
      id,
      problem.kind,
      kind,
      problem.kind === 'unknown-provider' ? problem.provider : undefined,
    )
  }
  return parsed.ref
}

export function sanitizeHostRow(row: Record<string, unknown>): ExportedHost {
  const out = {} as Record<string, unknown>
  for (const field of HOST_FIELDS) {
    // `undefined` becomes `null` so the file's shape stays stable across rows.
    out[field] = row[field] ?? null
  }
  out.credential_ref = readRef(row.credential_ref, String(out.id), 'host')
  return out as unknown as ExportedHost
}

/** An ssh key in an export: identity and public half, never the private half. */
export interface ExportedSshKey {
  id: string
  name: string
  key_type: string | null
  public_key: string | null
  certificate: string | null
  is_encrypted: number | null
  created_at: number | null
  updated_at: number | null
  /**
   * Which secret this key stored, and where — same rule as `ExportedHost`.
   *
   * This field used to be absent entirely, so every exported key described itself
   * as having no stored private material even when it had one. The target then
   * imported a key that could never authenticate and nothing said why.
   */
  credential_ref: CredentialRef | null
}

const SSH_KEY_FIELDS = [
  'id',
  'name',
  'key_type',
  'public_key',
  'certificate',
  'is_encrypted',
  'created_at',
  'updated_at',
] as const

export function sanitizeSshKeyRow(row: Record<string, unknown>): ExportedSshKey {
  const out = {} as Record<string, unknown>
  for (const field of SSH_KEY_FIELDS) {
    out[field] = row[field] ?? null
  }
  out.credential_ref = readRef(
    row.credential_ref,
    String(out.id),
    'ssh-key',
  )
  return out as unknown as ExportedSshKey
}

/**
 * True when a string still looks like secret material.
 *
 * Used only by the export path's own test as a backstop: if a future whitelist
 * accidentally includes a secret column, the test fails even when nobody updated
 * the list of forbidden field names.
 */
export function looksLikeSecretMaterial(value: string): boolean {
  return (
    value.includes('BEGIN OPENSSH PRIVATE KEY')
    || value.includes('BEGIN RSA PRIVATE KEY')
    || value.includes('BEGIN PRIVATE KEY')
  )
}
