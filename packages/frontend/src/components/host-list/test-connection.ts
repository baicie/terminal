import type { Host } from '@/types'
import {
  probeSshHostKey,
  probeSshHostKeyViaJump,
} from '@/features/terminal/services/ssh-host-key'
import { buildSshJumpHostIpcConfig } from '@/features/terminal/services/ssh-jump-config'
import {
  startTerminalShell,
  withResolvedCredential,
} from '@/features/terminal/services/terminal-launcher'
import {
  createTerminalConnectionDeadline,
  remainingTerminalConnectionMs,
} from '@/features/terminal/services/terminal-connection-deadline'
import { terminalSessionTransport } from '@/features/terminal/services/terminal-session-transport'
import {
  buildTestConnectionHost,
  type TestConnectionAttemptInput,
  type TestConnectionHostKeyPrompt,
  type TestConnectionPins,
} from './test-connection-contract'

/**
 * A test connection is a normal launcher connection with the business parts
 * removed: no tab, Host row, recent-connection row or save prompt, and no
 * startup command, forwarding, SFTP or reconnect. The session is closed before
 * the result is reported. Keeping it on the launcher path is the point: a test
 * that authenticated through different code would prove nothing about Connect.
 */

export type TestConnectionOutcome =
  | { kind: 'success' }
  | { kind: 'host-key-prompt'; prompt: TestConnectionHostKeyPrompt }
  | { kind: 'host-key-changed'; prompt: TestConnectionHostKeyPrompt }
  | { kind: 'cancelled' }
  | { kind: 'timeout' }
  | { kind: 'cleanup-error'; error: unknown }
  | { kind: 'error'; error: unknown }

export interface TestConnectionRuntime {
  probeHostKey: typeof probeSshHostKey
  probeHostKeyViaJump: typeof probeSshHostKeyViaJump
  startShell: typeof startTerminalShell
  resolveHost: typeof withResolvedCredential
  closeSession: (sessionId: string) => Promise<void>
}

const defaultRuntime: TestConnectionRuntime = {
  probeHostKey: probeSshHostKey,
  probeHostKeyViaJump: probeSshHostKeyViaJump,
  startShell: startTerminalShell,
  resolveHost: withResolvedCredential,
  closeSession: sessionId => terminalSessionTransport.close(sessionId),
}

function isCancellationError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const record = error as Record<string, unknown>
  const kind = record.type ?? record.kind
  return kind === 'connection_cancelled'
}

function remainingOrTimeout(deadlineAt: number): number | null {
  const remaining = remainingTerminalConnectionMs(deadlineAt)
  return remaining === undefined || remaining <= 0 ? null : remaining
}

export async function runTestConnectionAttempt(
  input: TestConnectionAttemptInput,
  runtime: TestConnectionRuntime = defaultRuntime,
): Promise<TestConnectionOutcome> {
  const { draft, existingHost, jumpHost, attemptId, onPhase, isCancelled } =
    input
  const pins: TestConnectionPins = { ...input.pins }
  const deadlineAt = createTerminalConnectionDeadline()
  const target = buildTestConnectionHost(draft, existingHost)

  try {
    let resolvedJump: Host | undefined
    if (jumpHost) {
      resolvedJump = await runtime.resolveHost(jumpHost)
      if (isCancelled?.()) return { kind: 'cancelled' }
    }

    if (jumpHost && pins.expectedJumpHostKey === undefined) {
      const timeoutMs = remainingOrTimeout(deadlineAt)
      if (timeoutMs === null) return { kind: 'timeout' }
      onPhase?.('host-key')
      const probe = await runtime.probeHostKey(
        jumpHost.hostname,
        jumpHost.port,
        { timeoutMs },
      )
      const prompt = { role: 'jump' as const, probe, pins: { ...pins } }
      if (probe.status === 'changed') {
        return { kind: 'host-key-changed', prompt }
      }
      if (probe.status === 'unknown') {
        return { kind: 'host-key-prompt', prompt }
      }
      if (isCancelled?.()) return { kind: 'cancelled' }
    }

    if (pins.expectedHostKey === undefined) {
      const timeoutMs = remainingOrTimeout(deadlineAt)
      if (timeoutMs === null) return { kind: 'timeout' }
      onPhase?.('host-key')
      const probe =
        jumpHost && resolvedJump
          ? await runtime.probeHostKeyViaJump(
              target.hostname,
              target.port,
              buildSshJumpHostIpcConfig(
                target,
                resolvedJump,
                pins.expectedJumpHostKey,
              ),
              { timeoutMs },
            )
          : await runtime.probeHostKey(target.hostname, target.port, {
              timeoutMs,
            })
      const prompt = { role: 'target' as const, probe, pins: { ...pins } }
      if (probe.status === 'changed') {
        return { kind: 'host-key-changed', prompt }
      }
      if (probe.status === 'unknown') {
        return { kind: 'host-key-prompt', prompt }
      }
      if (isCancelled?.()) return { kind: 'cancelled' }
    }

    const timeoutMs = remainingOrTimeout(deadlineAt)
    if (timeoutMs === null) return { kind: 'timeout' }
    if (isCancelled?.()) return { kind: 'cancelled' }
    onPhase?.('connecting')
    const sessionId = await runtime.startShell(
      'remote',
      target,
      undefined,
      80,
      24,
      resolvedJump,
      pins.expectedHostKey,
      pins.expectedJumpHostKey,
      attemptId,
      timeoutMs,
    )

    onPhase?.('closing')
    let closeError: unknown = null
    try {
      await runtime.closeSession(sessionId)
    } catch (error) {
      // Authentication succeeded, but the test session may still exist. Hiding
      // that behind "success" would leave a backend session nobody owns.
      closeError = error
    }

    if (closeError !== null) return { kind: 'cleanup-error', error: closeError }
    if (isCancelled?.()) return { kind: 'cancelled' }
    return { kind: 'success' }
  } catch (error) {
    if (isCancelled?.() || isCancellationError(error)) {
      return { kind: 'cancelled' }
    }
    return { kind: 'error', error }
  }
}
