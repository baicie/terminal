import type { Host } from '@/types'
import type { SshHostKeyProbeResult } from '@/features/terminal/services/ssh-host-key'
import { formatIpcError } from '@/hooks/terminal-session-helpers'
import { generatePrefixedId } from '@/utils/id'
import type { HostFormState } from './host-dialog-advanced-fields'

export type TestConnectionValidation =
  | 'invalid-target'
  | 'credential-required'
  | 'jump-unavailable'
  | 'system-provider-test-unsupported'

export type TestConnectionPhase = 'host-key' | 'connecting' | 'closing'

export interface TestConnectionPins {
  expectedHostKey?: string
  expectedJumpHostKey?: string
}

export type HostTestConnectionState =
  | { status: 'idle' }
  | { status: 'running'; phase: TestConnectionPhase; elapsedMs: number }
  | {
      status: 'host-key'
      prompt: TestConnectionHostKeyPrompt
      pins: TestConnectionPins
      elapsedMs: number
    }
  | {
      status: 'host-key-changed'
      prompt: TestConnectionHostKeyPrompt
      elapsedMs: number
    }
  | { status: 'success'; elapsedMs: number }
  | { status: 'validation-error'; validation: TestConnectionValidation }
  | { status: 'error'; error: string; elapsedMs: number }
  | { status: 'cleanup-error'; error: string; elapsedMs: number }
  | { status: 'timeout'; elapsedMs: number }
  | { status: 'cancelled'; elapsedMs: number }

export function formatTestConnectionElapsed(milliseconds: number): string {
  if (milliseconds < 1_000) return `${Math.round(milliseconds)} ms`
  return `${(milliseconds / 1_000).toFixed(1)} s`
}

export interface TestConnectionHostKeyPrompt {
  role: 'jump' | 'target'
  probe: SshHostKeyProbeResult
  pins: TestConnectionPins
}

export interface TestConnectionAttemptInput {
  draft: HostFormState
  existingHost?: Host | null
  jumpHost?: Host
  attemptId: string
  pins?: TestConnectionPins
  onPhase?: (phase: TestConnectionPhase) => void
  isCancelled?: () => boolean
}

function hasStoredCredential(host?: Host | null): boolean {
  return Boolean(
    host &&
    !host.credentialRefProblem &&
    (host.credentialRef?.kinds.length ?? 0) > 0,
  )
}

/**
 * Reject what cannot work before opening a socket. The launcher still performs
 * its own fail-closed checks; this only keeps obvious form errors out of the
 * connection error category.
 */
export function validateTestConnection(
  draft: HostFormState,
  existingHost?: Host | null,
  jumpHost?: Host,
): TestConnectionValidation | null {
  const hostname = draft.hostname.trim()
  const username = draft.username.trim()
  if (
    hostname.length === 0 ||
    username.length === 0 ||
    !Number.isInteger(draft.port) ||
    draft.port < 1 ||
    draft.port > 65535
  ) {
    return 'invalid-target'
  }
  if (draft.jumpHostId && !jumpHost) return 'jump-unavailable'
  if (
    existingHost?.credentialRef &&
    existingHost.credentialRef.provider !== 'vault' &&
    !draft.password &&
    !(draft.privateKey ?? '').trim()
  ) {
    // Test Connection may be testing edited target fields. Reading the saved row's
    // system credential here would silently test a different machine.
    return 'system-provider-test-unsupported'
  }

  // These rows have a credential problem the launcher explains precisely
  // (damaged reference, imported key path). Reporting "enter a password" here
  // would hide the one repair the user actually needs.
  if (existingHost?.credentialRefProblem) return null
  if (existingHost?.identityFilePath && !draft.privateKey) return null

  const stored = hasStoredCredential(existingHost)
  if (draft.authType === 'password' && !draft.password && !stored) {
    return 'credential-required'
  }
  if (
    draft.authType === 'key' &&
    (draft.privateKey ?? '').trim().length === 0 &&
    !stored
  ) {
    return 'credential-required'
  }
  if (
    draft.authType === 'cert' &&
    ((draft.certificate ?? '').trim().length === 0 ||
      ((draft.privateKey ?? '').trim().length === 0 && !stored))
  ) {
    return 'credential-required'
  }
  return null
}

/**
 * Build the in-memory Host the launcher sees.
 *
 * The draft may not have an ID yet. The temporary ID never reaches SQLite: it
 * exists only so the launcher and its logs can identify this attempt.
 */
export function buildTestConnectionHost(
  draft: HostFormState,
  existingHost?: Host | null,
): Host {
  return {
    ...draft,
    id: existingHost?.id ?? generatePrefixedId('test-connection-host'),
    name: draft.name || `${draft.username.trim()}@${draft.hostname.trim()}`,
    createdAt: existingHost?.createdAt ?? 0,
    updatedAt: existingHost?.updatedAt ?? 0,
    credentialRef: existingHost?.credentialRef ?? null,
    credentialRefProblem: existingHost?.credentialRefProblem ?? null,
    identityFilePath: existingHost?.identityFilePath,
    agentForwarding: false,
    startupCommand: undefined,
    environment: undefined,
    shellIntegration: 'off',
    portForwards: [],
  }
}

/** Values that make an earlier test result stale. */
export function testConnectionSignature(
  draft: HostFormState,
  existingHost?: Host | null,
  jumpHost?: Host,
): string {
  return [
    draft.hostname,
    draft.port,
    draft.username,
    draft.authType,
    draft.password ?? '',
    draft.privateKey ?? '',
    draft.certificate ?? '',
    draft.jumpHostId ?? '',
    draft.jumpHostAuthType ?? '',
    existingHost?.id ?? '',
    existingHost?.updatedAt ?? '',
    existingHost?.credentialRef?.provider ?? '',
    existingHost?.credentialRef?.version ?? '',
    existingHost?.credentialRefProblem
      ? JSON.stringify(existingHost.credentialRefProblem)
      : '',
    existingHost?.identityFilePath ?? '',
    jumpHost?.id ?? '',
    jumpHost?.updatedAt ?? '',
  ].join('\u0000')
}

/**
 * Error text is safe to display only after removing the values the user just
 * typed. Rust errors normally contain no secret; this is the second layer that
 * keeps a provider or transport message from echoing one into the form.
 */
export function redactTestConnectionError(
  error: unknown,
  secrets: ReadonlyArray<string | undefined>,
): string {
  let text = formatIpcError(error)
  for (const secret of secrets) {
    if (!secret) continue
    text = text.split(secret).join('[redacted]')
  }
  text = text.replace(
    /-----BEGIN [^-]+-----[\s\S]*?-----END [^-]+-----/g,
    '[redacted key]',
  )
  return text.length > 2_000 ? `${text.slice(0, 2_000)}…` : text
}
