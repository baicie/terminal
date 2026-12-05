import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Host } from '@/types'
import en from '@/locales/en'
import type { HostFormState } from './host-dialog-advanced-fields'
import { HostFormSummary } from './host-form-summary'
import type { HostTestConnectionState } from './test-connection-contract'

const form: HostFormState = {
  name: 'Production',
  hostname: 'prod.example.test',
  port: 2222,
  username: 'deploy',
  authType: 'password',
  password: 'typed-password',
  privateKey: '',
  certificate: '',
  groupId: undefined,
  isFavorite: false,
  color: undefined,
  tags: [],
  portForwards: [],
  startupCommand: undefined,
  environment: undefined,
  jumpHostId: 'jump-1',
  jumpHostAuthType: undefined,
  agentForwarding: false,
  shellIntegration: 'off',
}

const jumpHost: Host = {
  id: 'jump-1',
  name: 'Bastion',
  hostname: 'bastion.example.test',
  port: 22,
  username: 'ops',
  authType: 'agent',
  isFavorite: false,
  tags: [],
  portForwards: [],
  agentForwarding: false,
  shellIntegration: 'off',
  createdAt: 1,
  updatedAt: 1,
}

function testConnection(state: HostTestConnectionState) {
  return {
    state,
    savingHostKey: false,
    start: vi.fn(),
    trustOnce: vi.fn(),
    trustAndSave: vi.fn(async () => undefined),
    cancel: vi.fn(),
  }
}

describe('C1 — host form summary', () => {
  it('shows the target, authentication, jump host and unsaved credential', () => {
    render(
      <HostFormSummary
        form={form}
        jumpHost={jumpHost}
        testConnection={testConnection({ status: 'idle' })}
      />,
    )

    expect(screen.getByText('deploy@prod.example.test:2222')).toBeTruthy()
    expect(screen.getByText(en['hosts.form.password'])).toBeTruthy()
    expect(
      screen.getByText('Bastion (ops@bastion.example.test:22)'),
    ).toBeTruthy()
    expect(
      screen.getByText(en['hosts.testConnection.temporaryCredential']),
    ).toBeTruthy()
  })

  it('starts a test from the summary button', () => {
    const connection = testConnection({ status: 'idle' })
    render(
      <HostFormSummary
        form={form}
        jumpHost={jumpHost}
        testConnection={connection}
      />,
    )

    fireEvent.click(
      screen.getByRole('button', {
        name: en['hosts.testConnection.action'],
      }),
    )

    expect(connection.start).toHaveBeenCalledTimes(1)
  })

  it('distinguishes a loaded legacy secret from unsaved input', () => {
    const legacyHost: Host = {
      ...jumpHost,
      id: 'host-1',
      name: 'Legacy',
      authType: 'password',
      password: 'typed-password',
    }
    render(
      <HostFormSummary
        form={form}
        host={legacyHost}
        jumpHost={jumpHost}
        testConnection={testConnection({ status: 'idle' })}
      />,
    )

    expect(
      screen.getByText(en['hosts.testConnection.legacyCredential']),
    ).toBeTruthy()
    expect(
      screen.queryByText(en['hosts.testConnection.temporaryCredential']),
    ).toBeNull()
  })

  it('reports success without exposing the secret', () => {
    render(
      <HostFormSummary
        form={form}
        jumpHost={jumpHost}
        testConnection={testConnection({
          status: 'success',
          elapsedMs: 420,
        })}
      />,
    )

    expect(
      screen.getByText(en['hosts.testConnection.successTitle']),
    ).toBeTruthy()
    expect(screen.getByText(/420 ms/)).toBeTruthy()
    expect(screen.queryByText('typed-password')).toBeNull()
  })

  it('lets the user cancel a running test without closing the form', () => {
    const connection = testConnection({
      status: 'running',
      phase: 'connecting',
      elapsedMs: 120,
    })
    render(
      <HostFormSummary
        form={form}
        jumpHost={jumpHost}
        testConnection={connection}
      />,
    )

    fireEvent.click(
      screen.getByRole('button', {
        name: en['common.cancel'],
      }),
    )

    expect(connection.cancel).toHaveBeenCalledTimes(1)
  })

  it('asks separately before trusting an unknown key and can use it once', () => {
    const connection = testConnection({
      status: 'host-key',
      elapsedMs: 90,
      pins: {},
      prompt: {
        role: 'target',
        pins: {},
        probe: {
          status: 'unknown',
          host: 'prod.example.test',
          port: 2222,
          algorithm: 'ssh-ed25519',
          fingerprint: 'SHA256:new-fingerprint',
          publicKey: 'ssh-ed25519 AAAATEST',
        },
      },
    })
    render(
      <HostFormSummary
        form={form}
        jumpHost={jumpHost}
        testConnection={connection}
      />,
    )

    expect(screen.getByText(/SHA256:new-fingerprint/)).toBeTruthy()
    fireEvent.click(
      screen.getByRole('button', {
        name: en['hosts.testConnection.trustOnce'],
      }),
    )
    expect(connection.trustOnce).toHaveBeenCalledTimes(1)
  })

  it('blocks a changed key and shows the redacted transport error', () => {
    const connection = testConnection({
      status: 'host-key-changed',
      elapsedMs: 80,
      prompt: {
        role: 'target',
        probe: {
          status: 'changed',
          host: 'prod.example.test',
          port: 2222,
          algorithm: 'ssh-ed25519',
          fingerprint: 'SHA256:changed-fingerprint',
          publicKey: 'ssh-ed25519 AAAATEST',
        },
        pins: {},
      },
    })
    const { rerender } = render(
      <HostFormSummary
        form={form}
        jumpHost={jumpHost}
        testConnection={connection}
      />,
    )
    expect(
      screen.getByText(en['hosts.testConnection.hostKeyChangedTitle']),
    ).toBeTruthy()

    rerender(
      <HostFormSummary
        form={form}
        jumpHost={jumpHost}
        testConnection={testConnection({
          status: 'error',
          error: 'auth failed: [redacted]',
          elapsedMs: 300,
        })}
      />,
    )
    expect(screen.getByText('auth failed: [redacted]')).toBeTruthy()
    expect(screen.getByText(/Elapsed: 300 ms/)).toBeTruthy()
  })
})
