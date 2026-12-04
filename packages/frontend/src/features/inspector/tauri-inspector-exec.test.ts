import { beforeEach, describe, expect, it, vi } from 'vitest'

const invokeMock = vi.fn()

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}))

import {
  __activeInspectorExecIdsForTests,
  tauriInspectorExec,
} from './tauri-inspector-exec'

beforeEach(() => {
  invokeMock.mockReset()
})

describe('tauri inspector exec ownership', () => {
  it('forgets the exec id when the IPC call rejects', async () => {
    invokeMock.mockRejectedValue(new Error('session gone'))

    await expect(
      tauriInspectorExec.exec('session-a', 'uname -s', 1000),
    ).rejects.toThrow('session gone')

    expect(__activeInspectorExecIdsForTests()).toEqual([])
  })

  it('forgets every rejected exec after repeated failures', async () => {
    invokeMock.mockRejectedValue(new Error('session gone'))

    await Promise.all(
      Array.from({ length: 25 }, (_, index) =>
        tauriInspectorExec
          .exec('session-a', `probe-${index}`, 1000)
          .catch(() => undefined),
      ),
    )

    expect(__activeInspectorExecIdsForTests()).toEqual([])
  })

  it('cancels one named exec without touching a concurrent one', async () => {
    const releases: Array<() => void> = []
    invokeMock.mockImplementation(
      (command: string, payload: { execId: string }) =>
        command === 'session_exec_cancel'
          ? Promise.resolve(true)
          : new Promise(resolve => {
              releases.push(() => resolve({ stdout: payload.execId }))
            }),
    )

    const a = tauriInspectorExec.exec('session-a', 'probe-a', 1000, {
      id: 'exec-a',
    })
    const b = tauriInspectorExec.exec('session-b', 'probe-b', 1000, {
      id: 'exec-b',
    })
    await Promise.resolve()
    expect(__activeInspectorExecIdsForTests()).toEqual(['exec-a', 'exec-b'])

    await tauriInspectorExec.cancel?.('exec-a')
    expect(__activeInspectorExecIdsForTests()).toEqual(['exec-b'])
    expect(invokeMock).toHaveBeenCalledWith('session_exec_cancel', {
      execId: 'exec-a',
    })

    releases.forEach(release => release())
    await Promise.all([a, b])
    expect(__activeInspectorExecIdsForTests()).toEqual([])
  })

  it('does not cancel an already-finished exec twice', async () => {
    invokeMock.mockResolvedValue({ stdout: 'Linux', exitCode: 0 })
    await tauriInspectorExec.exec('session-a', 'uname -s', 1000, {
      id: 'exec-finished',
    })

    invokeMock.mockClear()
    await tauriInspectorExec.cancel?.('exec-finished')
    expect(invokeMock).not.toHaveBeenCalled()
  })
})
