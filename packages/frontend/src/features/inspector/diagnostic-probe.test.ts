import { describe, expect, it, vi } from 'vitest'
import type { InspectorExec, InspectorExecResult } from './inspector-probe'
import { runDiagnosticProbe } from './diagnostic-probe'

function answer(output: string, command = 'fixed'): InspectorExecResult {
  return { stdout: output, stderr: '', exitCode: 0, command }
}

function execWith(
  handler: (kind: string) => InspectorExecResult | Promise<InspectorExecResult>,
): InspectorExec {
  return {
    exec: vi.fn(async (_session, _request, kind) => handler(kind)),
  }
}

describe('diagnostic probe', () => {
  it('detects the platform and requests the fixed process probe', async () => {
    const exec = execWith(kind => {
      if (kind === 'detect') return answer('Linux\n', 'uname -s')
      return answer('  7 1.0 1024 S worker\n', 'linux-processes')
    })
    const outcome = await runDiagnosticProbe(exec, {
      hostId: 'h',
      sessionId: 's',
      requestId: 'r',
      view: 'processes',
      now: () => 42,
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) throw new Error('expected a snapshot')
    expect(outcome.result).toMatchObject({
      hostId: 'h',
      sessionId: 's',
      platform: 'linux',
      observedAt: 42,
      truncated: false,
    })
    expect(outcome.result.processes?.[0]).toMatchObject({
      pid: 7,
      name: 'worker',
      memoryBytes: 1024 * 1024,
    })
    expect(exec.exec).toHaveBeenNthCalledWith(1, 's', 'r', 'detect', 4_000)
    expect(exec.exec).toHaveBeenNthCalledWith(
      2,
      's',
      'r',
      'linux-processes',
      8_000,
    )
  })

  it('falls back to the Windows detector and uses the Windows log probe', async () => {
    const exec = execWith(kind => {
      if (kind === 'detect') return answer('')
      if (kind === 'detect-windows') return answer('Microsoft Windows\n')
      return answer('2026-12-08T00:00:00Z|Error|boom\n', 'windows-logs')
    })
    const outcome = await runDiagnosticProbe(exec, {
      hostId: 'h',
      sessionId: 's',
      requestId: 'r',
      view: 'logs',
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) throw new Error('expected a snapshot')
    expect(outcome.result.platform).toBe('windows')
    expect(outcome.result.logs?.[0]).toMatchObject({
      level: 'error',
      text: 'boom',
    })
    expect(exec.exec).toHaveBeenCalledWith('s', 'r', 'windows-logs', 15_000)
  })

  it('reports cancellation from detection without starting a probe', async () => {
    const exec: InspectorExec = {
      exec: vi.fn(async () => {
        throw new Error('exec_cancelled')
      }),
    }
    await expect(
      runDiagnosticProbe(exec, {
        hostId: 'h',
        sessionId: 's',
        requestId: 'r',
        view: 'logs',
      }),
    ).resolves.toMatchObject({ ok: false, reason: 'cancelled' })
    expect(exec.exec).toHaveBeenCalledTimes(1)
  })

  it('maps a probe transport error to timeout', async () => {
    const exec = execWith(kind => {
      if (kind === 'detect') return answer('Darwin\n')
      throw new Error('timeout')
    })
    await expect(
      runDiagnosticProbe(exec, {
        hostId: 'h',
        sessionId: 's',
        requestId: 'r',
        view: 'processes',
      }),
    ).resolves.toMatchObject({
      ok: false,
      reason: 'timeout',
      platform: 'darwin',
    })
  })

  it('keeps a disconnected probe distinct from a timeout', async () => {
    const exec = execWith(kind => {
      if (kind === 'detect') return answer('Linux\n')
      throw new Error('session disconnected')
    })
    await expect(
      runDiagnosticProbe(exec, {
        hostId: 'h',
        sessionId: 's',
        requestId: 'r',
        view: 'logs',
      }),
    ).resolves.toMatchObject({
      ok: false,
      reason: 'disconnected',
      platform: 'linux',
    })
  })

  it('carries a host-side output truncation into the snapshot', async () => {
    const exec = execWith(kind =>
      kind === 'detect'
        ? answer('Linux\n')
        : {
            ...answer('7 1.0 1024 S worker\n', 'linux-processes'),
            truncated: true,
          },
    )
    const outcome = await runDiagnosticProbe(exec, {
      hostId: 'h',
      sessionId: 's',
      requestId: 'r',
      view: 'processes',
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) throw new Error('expected a snapshot')
    expect(outcome.result.truncated).toBe(true)
    expect(outcome.result.notes.join(' ')).toContain('32 KiB')
  })

  it('treats an empty readable log source as success with a note', async () => {
    const exec = execWith(kind =>
      kind === 'detect' ? answer('Linux\n') : answer('', 'linux-logs'),
    )
    const outcome = await runDiagnosticProbe(exec, {
      hostId: 'h',
      sessionId: 's',
      requestId: 'r',
      view: 'logs',
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) throw new Error('expected a snapshot')
    expect(outcome.result.logs).toEqual([])
    expect(outcome.result.notes.join(' ')).toContain('no readable log entries')
  })
})
