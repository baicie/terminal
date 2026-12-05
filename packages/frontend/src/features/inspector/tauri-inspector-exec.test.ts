// The renderer names a fixed probe intent; Rust owns the command string.
//
// These tests pin the IPC shape: no `command` parameter, no renderer-chosen exec
// id, and cancellation keyed to the request that started the probe.

import { beforeEach, describe, expect, it, vi } from 'vitest'

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }))

vi.mock('@tauri-apps/api/core', () => ({ invoke }))

import { tauriInspectorExec } from './tauri-inspector-exec'

beforeEach(() => {
  invoke.mockReset()
})

describe('the typed inspector bridge', () => {
  it('sends a probe kind, not a command or exec id', async () => {
    invoke.mockResolvedValueOnce({
      stdout: 'Linux',
      stderr: '',
      exitCode: 0,
      command: 'uname -s',
    })

    const result = await tauriInspectorExec.exec(
      'session-1',
      'request-1',
      'detect',
      4_000,
    )

    expect(invoke).toHaveBeenCalledWith('inspector_exec', {
      sessionId: 'session-1',
      requestId: 'request-1',
      probeKind: 'detect',
      timeoutMs: 4_000,
    })
    expect(result).toEqual({
      stdout: 'Linux',
      stderr: '',
      exitCode: 0,
      command: 'uname -s',
    })
  })

  it('returns the command Rust actually ran as provenance', async () => {
    invoke.mockResolvedValueOnce({
      stdout: 'os=Linux\n',
      stderr: '',
      exitCode: 0,
      command: 'fixed-linux-script',
    })

    const result = await tauriInspectorExec.exec(
      'session-1',
      'request-linux',
      'linux',
      8_000,
    )
    expect(result.command).toBe('fixed-linux-script')
  })
})

describe('cancellation is per request', () => {
  it('cancels by request id and refuses that request’s next exec', async () => {
    invoke.mockResolvedValueOnce(false)
    await tauriInspectorExec.cancel?.('request-cancelled')
    expect(invoke).toHaveBeenCalledWith('inspector_exec_cancel', {
      requestId: 'request-cancelled',
    })

    invoke.mockClear()
    await expect(
      tauriInspectorExec.exec('session-1', 'request-cancelled', 'detect', 1_000),
    ).rejects.toThrow(/cancelled/)
    expect(
      invoke,
      'a cancelled request must not start another exec',
    ).not.toHaveBeenCalled()
  })

  it('does not cancel a different request', async () => {
    invoke.mockResolvedValueOnce(false)
    await tauriInspectorExec.cancel?.('request-cancelled-2')

    invoke.mockResolvedValueOnce({
      stdout: 'Linux',
      stderr: '',
      exitCode: 0,
      command: 'uname -s',
    })
    const result = await tauriInspectorExec.exec(
      'session-1',
      'request-fresh',
      'detect',
      1_000,
    )
    expect(result.stdout).toBe('Linux')
  })
})
