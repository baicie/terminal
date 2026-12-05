/**
 * Resolves the secrets one connection needs, at the moment it connects.
 *
 * Lives beside the session service so `session.ts` stays within its size limit and
 * so the rule has one home: inline secrets from a form are used as-is; otherwise
 * the host's `credentialRef` decides, and a reference the vault cannot satisfy
 * fails the connection with an explanation instead of attempting an empty login.
 *
 * A *damaged* reference is its own failure. Before this, an unparseable or
 * foreign-provider pointer was flattened to "no reference", which made a host whose
 * vault entry existed connect with an empty password — a login failure that names
 * nothing about the real cause. See `docs/phase10/10-credential-boundary-adr.md` §4.
 */

import { SessionCredentialResolver } from '@/service/credential-boundary'
import type {
  CredentialRef,
  CredentialRefProblem,
  CredentialResolutionFailure,
  HostMetadata,
} from '@/service/credential-boundary'
import {
  providerRegistry,
  registerBuiltInProviders,
} from '@/service/credential-provider-registry'
import { vaultSecretProvider } from '@/service/vault-secret-provider'

export interface SessionCredentialInput {
  id: string
  name: string
  hostname: string
  port: number
  username: string
  authType: string
  password?: string
  privateKey?: string
  /** A key file path an OpenSSH import recorded; see the guard in the resolver. */
  identityFilePath?: string
  credentialRef?: CredentialRef | null
  credentialRefProblem?: CredentialRefProblem | null
}

export type SessionCredentialOutcome =
  | { ok: true; password?: string; privateKey?: string }
  /**
   * The failure, with the resolver's structured reason when there was one.
   *
   * `reason` and `vaultState` are absent for failures this module raises itself
   * (a damaged reference, a not-yet-bound import path); those are already
   * terminal and the caller classifies them by the error type it throws.
   */
  | {
      ok: false
      message: string
      reason?: CredentialResolutionFailure['reason']
      /** Which vault situation stopped the read, when the provider could say. */
      vaultState?: 'uninitialized' | 'locked' | 'unusable'
    }

/** The sentence a user can act on, per failure mode. Never contains a secret. */
export function describeRefProblem(problem: CredentialRefProblem): string {
  switch (problem.kind) {
    case 'unknown-provider':
      return `This host's credentials name an unknown provider "${problem.provider}". Re-save the host's credentials to store them in the vault.`
    case 'provider-unavailable':
      return `This host's credentials are stored with "${problem.provider}", which this build does not include. Use a build with that provider, or re-save the host's credentials in the vault.`
    case 'unsupported-format':
      return `This host's credentials use a newer reference format (${problem.formatVersion}). Update Terminal, or re-save the host's credentials.`
    case 'unsupported-version':
      return `This host's credentials were saved by a newer version (generation ${problem.version}). Update Terminal, or re-save the host's credentials.`
    case 'empty-kinds':
      return "This host records a stored credential but names none. Re-save the host's credentials."
    case 'malformed':
      return `This host's stored credential reference cannot be read (${problem.detail}). Re-save the host's credentials.`
    case 'kind-not-allowed':
      return `This host's stored credential names a "${problem.credentialKind}" secret a ${problem.resourceType} record cannot hold. Re-save the host's credentials.`
  }
}

export async function resolveSessionCredential(
  host: SessionCredentialInput,
): Promise<SessionCredentialOutcome> {
  // Agent authentication resolves nothing, on every path. `withResolvedCredential`
  // already short-circuits it; repeating the rule here keeps the two entry points
  // from disagreeing about which guards apply — the shape that let a damaged
  // reference slip through on the terminal path.
  if (host.authType === 'agent') return { ok: true }
  const inlinePassword = host.password
  const inlineKey = host.privateKey
  if (inlinePassword || inlineKey) {
    return { ok: true, password: inlinePassword, privateKey: inlineKey }
  }
  // A host imported from an ssh config may carry a *path* to a key file instead
  // of key material. That path is never read implicitly: doing so would mean the
  // app opens arbitrary files during a connection attempt, and a path that has
  // since moved would fail in a way the user cannot connect to anything.
  // Import resolves the file explicitly (with the user's consent) and stores the
  // material in the vault; until that happens, say what is missing.
  if (host.identityFilePath) {
    return {
      ok: false,
      message:
        `This host was imported with the key file ${host.identityFilePath}, which ` +
        'has not been imported into the vault yet. Open the host and re-select the ' +
        'key, or connect with the SSH agent instead.',
    }
  }
  // Refuse before touching the vault: the row says a credential exists and this
  // build cannot name it. Connecting with nothing would look like a wrong password.
  if (host.credentialRefProblem) {
    return { ok: false, message: describeRefProblem(host.credentialRefProblem) }
  }
  const metadata: HostMetadata = {
    id: host.id,
    name: host.name,
    hostname: host.hostname,
    port: host.port,
    username: host.username,
    authType: host.authType,
    credentialRef: host.credentialRef ?? null,
  }
  // The registry is what makes `ref.provider` mean something. Registering here
  // (idempotently) avoids pulling the Tauri-backed vault module into the registry
  // module itself, which would make every credential test require a Tauri host.
  //
  // A reference naming a backend this build does not have is reported as a corrupt
  // reference — the recovery is the same (clear or re-save) and it must not consume
  // the reconnect budget — never resolved against the vault instead.
  registerBuiltInProviders(providerRegistry, vaultSecretProvider)
  const resolved = await new SessionCredentialResolver(
    vaultSecretProvider,
    providerRegistry,
  ).resolve(metadata)
  // Keep the whole failure, not just its sentence. The reason is what lets the
  // session classifier tell a locked vault from a network error instead of
  // matching text, and `state` is what lets the pane choose between "create",
  // "unlock" and "check the vault".
  //
  // Mapped rather than returned as-is: the resolver names the field `state` and
  // this module names it `vaultState` (its `reason` field is also present for
  // failures that are not vault ones). Returning the resolver object directly
  // type-checks only because both are structurally close — and silently drops
  // the state, which is what the launcher then cannot forward.
  if (!resolved.ok) {
    return {
      ok: false,
      message: resolved.message,
      reason: resolved.reason,
      ...('state' in resolved && resolved.state !== undefined
        ? { vaultState: resolved.state }
        : {}),
    }
  }
  return {
    ok: true,
    password: resolved.credential.password,
    privateKey: resolved.credential.privateKey,
  }
}
