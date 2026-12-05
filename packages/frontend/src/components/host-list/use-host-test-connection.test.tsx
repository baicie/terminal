import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostFormState } from './host-dialog-advanced-fields'
import { useHostTestConnection } from './use-host-test-connection'

const mocks = vi.hoisted(() => ({
  run: vi.fn(),
  cancelConnection: vi.fn(async () => undefined),
  learnHostKey: vi.fn(async () => undefined),
}))

const PUBLIC_KEY = 'test-public-key-value'

vi.mock('./test-connection', async importOriginal => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return { ...actual, runTestConnectionAttempt: mocks.run }
})

vi.mock('@/features/terminal/services/terminal-session-transport', () => ({
  terminalSessionTransport: {
    cancelConnection: mocks.cancelConnection,
    close: vi.fn(async () => undefined),
  },
}))

vi.mock('@/features/terminal/services/ssh-host-key', async importOriginal => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return { ...actual, learnSshHostKey: mocks.learnHostKey }
})

const form: HostFormState = {
  name: 'Test host',
  hostname: 'example.test',
  port: 22,
  username: 'root',
  authType: 'password',
  password: 'password',
  privateKey: '',
  certificate: '',
  groupId: undefined,
  isFavorite: false,
  color: undefined,
  tags: [],
  portForwards: [],
  startupCommand: undefined,
  environment: undefined,
  jumpHostId: undefined,
  jumpHostAuthType: undefined,
  agentForwarding: false,
  shellIntegration: 'off',
}

beforeEach(() => {
  mocks.run.mockReset()
  mocks.cancelConnection.mockClear()
  mocks.learnHostKey.mockClear()
})

describe('C1 — Test Connection attempt ownership', () => {
  it('cancels the active attempt when a credential edit invalidates it', async () => {
    mocks.run.mockImplementation(() => new Promise(() => undefined))
    const { result, rerender } = renderHook(
      ({ currentForm }) =>
        useHostTestConnection({
          open: true,
          form: currentForm,
        }),
      { initialProps: { currentForm: form } },
    )

    act(() => result.current.start())
    await waitFor(() => expect(mocks.run).toHaveBeenCalledTimes(1))
    const attemptId = mocks.run.mock.calls[0][0].attemptId as string
    expect(result.current.state.status).toBe('running')

    rerender({ currentForm: { ...form, password: 'changed' } })

    await waitFor(() =>
      expect(mocks.cancelConnection).toHaveBeenCalledWith(attemptId),
    )
    expect(result.current.state.status).toBe('idle')
  })

  it('cancels the active attempt when the dialog closes', async () => {
    mocks.run.mockImplementation(() => new Promise(() => undefined))
    const { result, rerender } = renderHook(
      ({ open }) =>
        useHostTestConnection({
          open,
          form,
        }),
      { initialProps: { open: true } },
    )

    act(() => result.current.start())
    await waitFor(() => expect(mocks.run).toHaveBeenCalledTimes(1))
    const attemptId = mocks.run.mock.calls[0][0].attemptId as string

    rerender({ open: false })

    await waitFor(() =>
      expect(mocks.cancelConnection).toHaveBeenCalledWith(attemptId),
    )
    expect(result.current.state.status).toBe('idle')
  })

  it('reuses the same attempt when the user trusts an unknown key once', async () => {
    mocks.run
      .mockResolvedValueOnce({
        kind: 'host-key-prompt',
        prompt: {
          role: 'target',
          probe: {
            status: 'unknown',
            host: 'example.test',
            port: 22,
            algorithm: 'test-algorithm',
            fingerprint: 'SHA256:new',
            publicKey: PUBLIC_KEY,
          },
          pins: {},
        },
      })
      .mockResolvedValueOnce({ kind: 'success' })
    const { result } = renderHook(() =>
      useHostTestConnection({ open: true, form }),
    )

    act(() => result.current.start())
    await waitFor(() => expect(result.current.state.status).toBe('host-key'))
    const firstAttemptId = mocks.run.mock.calls[0][0].attemptId as string

    act(() => result.current.trustOnce())
    await waitFor(() => expect(result.current.state.status).toBe('success'))

    expect(mocks.run.mock.calls[1][0].attemptId).toBe(firstAttemptId)
    expect(mocks.run.mock.calls[1][0].pins).toEqual({
      expectedHostKey: PUBLIC_KEY,
    })
  })
})
