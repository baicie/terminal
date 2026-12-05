import { describe, expect, it, vi } from 'vitest'
import type { InspectorExec } from './inspector-probe'
import { createOwnedInspectorExec } from './inspector-exec-owner'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(next => {
    resolve = next
  })
  return { promise, resolve }
}

describe('owned inspector exec', () => {
  it('cancels exactly its own id without touching another owner', async () => {
    const pending = deferred<{
      stdout: string
      stderr: string
      exitCode: number | null
    }>()
    const transport: InspectorExec = {
      exec: vi.fn(
        (
          _sessionId: string,
          _command: string,
          _timeoutMs: number,
          _identity?: { id: string },
        ) => pending.promise,
      ),
      cancel: vi.fn(() => Promise.resolve()),
      cancelLast: vi.fn(() => Promise.resolve()),
    }
    const a = createOwnedInspectorExec(transport, 'a')
    const b = createOwnedInspectorExec(transport, 'b')
    a.begin()
    b.begin()
    const first = a.exec.exec('session-a', 'uname -s', 1)
    const second = b.exec.exec('session-b', 'uname -s', 1)
    await Promise.resolve()
    expect(transport.exec).toHaveBeenCalledTimes(2)
    expect(transport.exec).toHaveBeenNthCalledWith(
      1,
      'session-a',
      'uname -s',
      1,
      { id: 'a-1' },
    )
    expect(transport.exec).toHaveBeenNthCalledWith(
      2,
      'session-b',
      'uname -s',
      1,
      { id: 'b-1' },
    )
    await a.cancel()
    expect(transport.cancel).toHaveBeenCalledTimes(1)
    expect(transport.cancel).toHaveBeenCalledWith('a-1')
    expect(transport.cancelLast).not.toHaveBeenCalled()
    await expect(a.exec.exec('session-a', 'os', 1)).rejects.toThrow('cancelled')
    expect(transport.exec).toHaveBeenCalledTimes(2)
    pending.resolve({ stdout: '', stderr: '', exitCode: 0 })
    await Promise.all([first, second])
  })

  it('falls back to cancelLast when the transport has no id API', async () => {
    const pending = deferred<{
      stdout: string
      stderr: string
      exitCode: number | null
    }>()
    const transport: InspectorExec = {
      exec: vi.fn(() => pending.promise),
      cancelLast: vi.fn(() => Promise.resolve()),
    }
    const owned = createOwnedInspectorExec(transport, 'legacy')
    owned.begin()
    const run = owned.exec.exec('session-a', 'uname -s', 1)
    await Promise.resolve()
    await owned.cancel()
    expect(transport.cancelLast).toHaveBeenCalledTimes(1)
    pending.resolve({ stdout: '', stderr: '', exitCode: 0 })
    await run
  })

  it('rejects the second command of a probe cancelled during its first command', async () => {
    const pending = deferred<{
      stdout: string
      stderr: string
      exitCode: number | null
    }>()
    const transport: InspectorExec = {
      exec: vi.fn(() => pending.promise),
      cancel: vi.fn(() => Promise.resolve()),
    }
    const owned = createOwnedInspectorExec(transport, 'race')
    owned.begin()
    const first = owned.exec.exec('session-a', 'uname -s', 1)
    await Promise.resolve()
    await owned.cancel()
    pending.resolve({ stdout: 'Linux', stderr: '', exitCode: 0 })
    await first
    await expect(owned.exec.exec('session-a', 'probe', 1)).rejects.toThrow(
      'cancelled',
    )
    expect(transport.exec).toHaveBeenCalledTimes(1)
  })
})
