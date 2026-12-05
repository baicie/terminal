import { describe, expect, it, vi } from 'vitest'
import type { Host } from '@/types'
import type { SshHostKeyProbeResult } from '@/features/terminal/services/ssh-host-key'
import type { HostFormState } from './host-dialog-advanced-fields'
import {
  buildTestConnectionHost,
  redactTestConnectionError,
  validateTestConnection,
} from './test-connection-contract'
import {
  runTestConnectionAttempt,
  type TestConnectionRuntime,
} from './test-connection'

const TEST_PASSWORD = 'test-password-value'

function draft(overrides: Partial<HostFormState> = {}): HostFormState {
  return {
    name: 'Test host',
    hostname: 'example.test',
    port: 22,
    username: 'root',
    authType: 'password',
    password: TEST_PASSWORD,
    privateKey: '',
    certificate: '',
    groupId: undefined,
    isFavorite: false,
    color: undefined,
    tags: [],
    portForwards: [],
    startupCommand: 'touch /tmp/should-not-run',
    environment: { SHOULD_NOT_RUN: '1' },
    jumpHostId: undefined,
    jumpHostAuthType: undefined,
    agentForwarding: true,
    shellIntegration: 'zsh',
    ...overrides,
  }
}

function host(overrides: Partial<Host> = {}): Host {
  return {
    id: 'host-1',
    name: 'Saved host',
    hostname: 'example.test',
    port: 22,
    username: 'root',
    authType: 'password',
    isFavorite: false,
    tags: [],
    portForwards: [],
    agentForwarding: false,
    shellIntegration: 'off',
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  }
}

function probe(status: SshHostKeyProbeResult['status']): SshHostKeyProbeResult {
  return {
    status,
    host: 'example.test',
    port: 22,
    algorithm: 'test-algorithm',
    fingerprint: 'SHA256:test-fingerprint',
    publicKey: 'test-public-key AAAATEST',
  }
}

function runtime(
  overrides: Partial<TestConnectionRuntime> = {},
): TestConnectionRuntime {
  return {
    probeHostKey: vi.fn(async () => probe('trusted')),
    probeHostKeyViaJump: vi.fn(async () => probe('trusted')),
    startShell: vi.fn(async () => 'session-1'),
    resolveHost: vi.fn(async (value: Host) => value),
    closeSession: vi.fn(async () => undefined),
    ...overrides,
  }
}

describe('C1 — Test Connection draft validation', () => {
  it('rejects an invalid target before any network operation', () => {
    expect(validateTestConnection(draft({ hostname: '', password: 'x' }))).toBe(
      'invalid-target',
    )
    expect(validateTestConnection(draft({ port: 0 }))).toBe('invalid-target')
    expect(validateTestConnection(draft({ username: '' }))).toBe(
      'invalid-target',
    )
  })

  it('requires a credential for a new host but accepts a stored one when editing', () => {
    expect(validateTestConnection(draft({ password: '' }))).toBe(
      'credential-required',
    )
    expect(
      validateTestConnection(
        draft({ password: '' }),
        host({
          credentialRef: {
            provider: 'vault',
            version: 2,
            kinds: ['password'],
          },
        }),
      ),
    ).toBeNull()
  })

  it('leaves a damaged stored reference for the launcher to explain precisely', () => {
    expect(
      validateTestConnection(
        draft({ password: '' }),
        host({
          credentialRef: null,
          credentialRefProblem: { kind: 'malformed', detail: 'bad json' },
        }),
      ),
    ).toBeNull()
  })

  it('requires the public certificate and its signing key for certificate auth', () => {
    expect(
      validateTestConnection(
        draft({ authType: 'cert', certificate: '', privateKey: '' }),
      ),
    ).toBe('credential-required')
    expect(
      validateTestConnection(
        draft({
          authType: 'cert',
          certificate: 'certificate',
          privateKey: '',
        }),
      ),
    ).toBe('credential-required')
  })

  it('rejects a jump host that is no longer in the host list', () => {
    expect(
      validateTestConnection(draft({ jumpHostId: 'gone' }), null, undefined),
    ).toBe('jump-unavailable')
  })

  it('does not test an edited draft against a system-stored secret', () => {
    expect(
      validateTestConnection(
        draft({ password: '' }),
        host({
          credentialRef: {
            provider: 'system-keychain',
            version: 3,
            kinds: ['password'],
          },
        }),
      ),
    ).toBe('system-provider-test-unsupported')
  })
})

describe('C1 — the tested host is an in-memory snapshot', () => {
  it('removes startup, forwarding and shell-integration behaviour', () => {
    const tested = buildTestConnectionHost(draft(), host())
    expect(tested).toMatchObject({
      id: 'host-1',
      startupCommand: undefined,
      environment: undefined,
      shellIntegration: 'off',
      agentForwarding: false,
      portForwards: [],
    })
    expect(tested.password).toBe(TEST_PASSWORD)
  })

  it('can test a draft that has never had a database primary key', () => {
    const tested = buildTestConnectionHost(draft())
    expect(tested.id).toMatch(/^test-connection-host_/)
    expect(tested.createdAt).toBe(0)
  })
})

describe('C1 — launcher-based test attempt', () => {
  it('checks the key, authenticates through the launcher and closes the session', async () => {
    const order: string[] = []
    const runtimeMock = runtime({
      probeHostKey: vi.fn(async () => {
        order.push('probe')
        return probe('trusted')
      }),
      startShell: vi.fn(async () => {
        order.push('start')
        return 'session-1'
      }),
      closeSession: vi.fn(async () => {
        order.push('close')
      }),
    })

    const outcome = await runTestConnectionAttempt(
      {
        draft: draft(),
        existingHost: host(),
        attemptId: 'attempt-1',
      },
      runtimeMock,
    )

    expect(outcome).toEqual({ kind: 'success' })
    expect(order).toEqual(['probe', 'start', 'close'])
    const startCall = vi.mocked(runtimeMock.startShell).mock.calls[0]
    expect(startCall[0]).toBe('remote')
    expect(startCall[1]).toMatchObject({
      id: 'host-1',
      hostname: 'example.test',
      port: 22,
      username: 'root',
      agentForwarding: false,
      startupCommand: undefined,
      environment: undefined,
      shellIntegration: 'off',
    })
    expect(startCall[8]).toBe('attempt-1')
    expect(vi.mocked(runtimeMock.closeSession)).toHaveBeenCalledWith(
      'session-1',
    )
  })

  it('does not authenticate when the host key is unknown', async () => {
    const runtimeMock = runtime({
      probeHostKey: vi.fn(async () => probe('unknown')),
    })

    const outcome = await runTestConnectionAttempt(
      { draft: draft(), attemptId: 'attempt-1' },
      runtimeMock,
    )

    expect(outcome.kind).toBe('host-key-prompt')
    expect(runtimeMock.startShell).not.toHaveBeenCalled()
    expect(runtimeMock.closeSession).not.toHaveBeenCalled()
  })

  it('blocks a changed host key before authenticating', async () => {
    const runtimeMock = runtime({
      probeHostKey: vi.fn(async () => probe('changed')),
    })

    const outcome = await runTestConnectionAttempt(
      { draft: draft(), attemptId: 'attempt-1' },
      runtimeMock,
    )

    expect(outcome.kind).toBe('host-key-changed')
    expect(runtimeMock.startShell).not.toHaveBeenCalled()
  })

  it('checks the jump host before the target and reuses the resolved jump credential', async () => {
    const order: string[] = []
    const jump = host({
      id: 'jump-1',
      hostname: 'jump.test',
      password: 'jump',
    })
    const resolvedJump = { ...jump, password: 'resolved-jump' }
    const runtimeMock = runtime({
      resolveHost: vi.fn(async () => resolvedJump),
      probeHostKey: vi.fn(async (value: string) => {
        order.push(`probe:${value}`)
        return probe('trusted')
      }),
      probeHostKeyViaJump: vi.fn(async () => {
        order.push('probe:target')
        return probe('trusted')
      }),
      startShell: vi.fn(async () => {
        order.push('start')
        return 'session-1'
      }),
      closeSession: vi.fn(async () => {
        order.push('close')
      }),
    })

    const outcome = await runTestConnectionAttempt(
      {
        draft: draft({
          jumpHostId: 'jump-1',
          jumpHostAuthType: 'password',
        }),
        jumpHost: jump,
        attemptId: 'attempt-1',
      },
      runtimeMock,
    )

    expect(outcome).toEqual({ kind: 'success' })
    expect(order).toEqual(['probe:jump.test', 'probe:target', 'start', 'close'])
    const startCall = vi.mocked(runtimeMock.startShell).mock.calls[0]
    expect(startCall[5]).toBe(resolvedJump)
  })

  it('prompts for the jump key without touching the target', async () => {
    const jump = host({ id: 'jump-1', hostname: 'jump.test' })
    const runtimeMock = runtime({
      probeHostKey: vi.fn(async () => probe('unknown')),
    })

    const outcome = await runTestConnectionAttempt(
      {
        draft: draft({ jumpHostId: 'jump-1' }),
        jumpHost: jump,
        attemptId: 'attempt-1',
      },
      runtimeMock,
    )

    expect(outcome.kind).toBe('host-key-prompt')
    if (outcome.kind !== 'host-key-prompt') return
    expect(outcome.prompt.role).toBe('jump')
    expect(runtimeMock.probeHostKeyViaJump).not.toHaveBeenCalled()
    expect(runtimeMock.startShell).not.toHaveBeenCalled()
  })

  it('skips probes for keys the user accepted for this attempt', async () => {
    const runtimeMock = runtime()

    const outcome = await runTestConnectionAttempt(
      {
        draft: draft(),
        attemptId: 'attempt-1',
        pins: {
          expectedHostKey: 'pinned-host-key',
          expectedJumpHostKey: 'pinned-jump-key',
        },
      },
      runtimeMock,
    )

    expect(outcome).toEqual({ kind: 'success' })
    expect(runtimeMock.probeHostKey).not.toHaveBeenCalled()
    expect(runtimeMock.probeHostKeyViaJump).not.toHaveBeenCalled()
    expect(runtimeMock.startShell).toHaveBeenCalled()
  })

  it('closes a session that arrives after the attempt was cancelled', async () => {
    let cancelled = false
    const runtimeMock = runtime({
      startShell: vi.fn(async () => {
        cancelled = true
        return 'session-1'
      }),
    })

    const outcome = await runTestConnectionAttempt(
      {
        draft: draft(),
        attemptId: 'attempt-1',
        isCancelled: () => cancelled,
      },
      runtimeMock,
    )

    expect(outcome).toEqual({ kind: 'cancelled' })
    expect(runtimeMock.closeSession).toHaveBeenCalledWith('session-1')
  })

  it('reports a failed cleanup instead of pretending the test succeeded', async () => {
    const runtimeMock = runtime({
      closeSession: vi.fn(async () => {
        throw new Error('backend refused to close the test session')
      }),
    })

    const outcome = await runTestConnectionAttempt(
      { draft: draft(), attemptId: 'attempt-1' },
      runtimeMock,
    )

    expect(outcome).toMatchObject({ kind: 'cleanup-error' })
    if (outcome.kind !== 'cleanup-error') return
    expect(String(outcome.error)).toContain('refused to close')
  })

  it('stops before opening a session when cancelled during the key probe', async () => {
    let cancelled = false
    const runtimeMock = runtime({
      probeHostKey: vi.fn(async () => {
        cancelled = true
        return probe('trusted')
      }),
    })

    const outcome = await runTestConnectionAttempt(
      {
        draft: draft(),
        attemptId: 'attempt-1',
        isCancelled: () => cancelled,
      },
      runtimeMock,
    )

    expect(outcome).toEqual({ kind: 'cancelled' })
    expect(runtimeMock.startShell).not.toHaveBeenCalled()
    expect(runtimeMock.closeSession).not.toHaveBeenCalled()
  })

  it('classifies a backend connection cancellation as cancelled', async () => {
    const runtimeMock = runtime({
      startShell: vi.fn(async () => {
        throw { type: 'connection_cancelled', message: 'cancelled' }
      }),
    })

    const outcome = await runTestConnectionAttempt(
      { draft: draft(), attemptId: 'attempt-1' },
      runtimeMock,
    )

    expect(outcome).toEqual({ kind: 'cancelled' })
  })
})

describe('C1 — display-safe failures', () => {
  it('removes the password and a PEM block from an echoed error', () => {
    const privateKey = [
      '-----BEGIN OPENSSH ' + 'PRIVATE KEY-----',
      'not-a-real-key',
      '-----END OPENSSH ' + 'PRIVATE KEY-----',
    ].join('\n')
    const text = redactTestConnectionError(
      new Error(`auth failed for ${TEST_PASSWORD} with ${privateKey}`),
      [TEST_PASSWORD],
    )
    expect(text).not.toContain(TEST_PASSWORD)
    expect(text).not.toContain('not-a-real-key')
    expect(text).toContain('[redacted]')
    expect(text).toContain('[redacted key]')
  })
})
