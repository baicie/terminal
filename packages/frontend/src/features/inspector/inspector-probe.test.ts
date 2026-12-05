// Running one Inspector probe, without a server.
//
// The exec layer is injected, so every rule the design names is testable here:
// the platform is detected before the probe, an unknown platform is reported
// rather than guessed, the renderer names a fixed intent instead of a command,
// and cancellation targets the request rather than the last exec.

import { describe, expect, it, vi } from 'vitest'
import {
  runInspectorProbe,
  type InspectorExec,
  type InspectorExecResult,
} from './inspector-probe'
import { parseProbeOutput, type InspectorProbeKind } from './server-inspector'

/** An exec double that answers per probe intent. */
function exec(
  answer: (kind: InspectorProbeKind) => {
    stdout: string
    stderr?: string
    exitCode?: number | null
    command?: string
  },
): InspectorExec {
  return {
    exec: vi.fn(
      async (
        _sessionId: string,
        _requestId: string,
        probeKind: InspectorProbeKind,
      ): Promise<InspectorExecResult> => {
        const result = answer(probeKind)
        return {
          stdout: result.stdout,
          stderr: result.stderr ?? '',
          exitCode: result.exitCode === undefined ? 0 : result.exitCode,
          command:
            result.command ??
            (probeKind === 'detect' ? 'uname -s' : `fixed-${probeKind}`),
        }
      },
    ),
  }
}

const options = {
  hostId: 'h-1',
  sessionId: 'tab-1',
  requestId: 'req-1',
  now: () => 1_000_000,
}

describe('platform detection comes first', () => {
  it('runs the Linux intent after seeing Linux', async () => {
    const subject = exec(kind =>
      kind === 'detect'
        ? { stdout: 'Linux\n' }
        : {
            stdout: [
              'os=Linux',
              'uptime=1000',
              'load=0.1 0.2 0.3',
              'mem=1000 250',
              'disk=2000 500',
            ].join('\n'),
          },
    )
    const outcome = await runInspectorProbe(subject, options)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.result.metrics).toMatchObject({
      uptimeSeconds: 1000,
      load1: 0.1,
      memoryTotalBytes: 1000,
      memoryUsedBytes: 250,
      diskTotalBytes: 2000,
      diskUsedBytes: 500,
    })
    expect(subject.exec).toHaveBeenNthCalledWith(
      1,
      'tab-1',
      'req-1',
      'detect',
      expect.any(Number),
    )
    expect(subject.exec).toHaveBeenNthCalledWith(
      2,
      'tab-1',
      'req-1',
      'linux',
      expect.any(Number),
    )
  })

  it('runs the Darwin intent after seeing Darwin', async () => {
    const subject = exec(kind =>
      kind === 'detect'
        ? { stdout: 'Darwin\n' }
        : { stdout: 'os=Darwin\nload=1.0 2.0 3.0\n' },
    )
    const outcome = await runInspectorProbe(subject, options)
    expect(outcome.ok && outcome.result.metrics.load1).toBe(1.0)
    expect(subject.exec).toHaveBeenLastCalledWith(
      'tab-1',
      'req-1',
      'darwin',
      expect.any(Number),
    )
  })

  it('refuses an unknown platform instead of guessing', async () => {
    const subject = exec(kind =>
      kind === 'detect' ? { stdout: 'FreeBSD\n' } : { stdout: '' },
    )
    const outcome = await runInspectorProbe(subject, options)
    expect(outcome).toMatchObject({
      ok: false,
      reason: 'unsupported-platform',
      platform: 'FreeBSD',
    })
    expect(subject.exec).toHaveBeenCalledTimes(1)
  })

  it('reports a session that does not answer detection as disconnected', async () => {
    const subject = exec(() => ({ stdout: '' }))
    const outcome = await runInspectorProbe(subject, options)
    expect(outcome).toMatchObject({ ok: false, reason: 'disconnected' })
  })

  it('reports a throwing exec as disconnected', async () => {
    const subject: InspectorExec = {
      exec: vi.fn(async () => {
        throw new Error('session is closed')
      }),
    }
    const outcome = await runInspectorProbe(subject, options)
    expect(outcome).toMatchObject({ ok: false, reason: 'disconnected' })
    expect(outcome.ok === false && outcome.message).toMatch(/closed/)
  })
})

describe('cancellation is its own outcome', () => {
  it('does not report a cancelled detection as a dead session', async () => {
    const subject: InspectorExec = {
      exec: vi.fn(async () => {
        throw new Error('inspector probe cancelled')
      }),
    }
    const outcome = await runInspectorProbe(subject, options)
    expect(outcome).toMatchObject({ ok: false, reason: 'cancelled' })
  })

  it('does not report a cancelled read as a timeout', async () => {
    const subject: InspectorExec = {
      exec: vi.fn(async (_sessionId, _requestId, probeKind: InspectorProbeKind) => {
        if (probeKind === 'detect') {
          return { stdout: 'Linux', stderr: '', exitCode: 0, command: 'uname -s' }
        }
        throw new Error('exec_cancelled')
      }),
    }
    const outcome = await runInspectorProbe(subject, options)
    expect(outcome).toMatchObject({
      ok: false,
      reason: 'cancelled',
      platform: 'linux',
    })
  })
})

describe('failures are classified, not blank', () => {
  it('reports a permission denial as denied', async () => {
    const subject = exec(kind =>
      kind === 'detect'
        ? { stdout: 'Linux' }
        : { stdout: '', stderr: 'Permission denied', exitCode: 1 },
    )
    const outcome = await runInspectorProbe(subject, options)
    expect(outcome).toMatchObject({
      ok: false,
      reason: 'denied',
      platform: 'linux',
    })
  })

  it('reports missing tools as failed rather than as zeros', async () => {
    const subject = exec(kind =>
      kind === 'detect'
        ? { stdout: 'Linux' }
        : { stdout: '', stderr: 'sh: free: not found', exitCode: 127 },
    )
    const outcome = await runInspectorProbe(subject, options)
    expect(outcome).toMatchObject({ ok: false, reason: 'failed' })
    expect(outcome.ok).toBe(false)
  })

  it('reports a throwing probe as a timeout', async () => {
    const subject: InspectorExec = {
      exec: vi.fn(async (_sessionId, _requestId, probeKind: InspectorProbeKind) => {
        if (probeKind === 'detect') {
          return { stdout: 'Linux', stderr: '', exitCode: 0, command: 'uname -s' }
        }
        throw new Error('deadline exceeded')
      }),
    }
    const outcome = await runInspectorProbe(subject, options)
    expect(outcome).toMatchObject({
      ok: false,
      reason: 'timeout',
      platform: 'linux',
    })
  })
})

describe('a partial result is still a result', () => {
  it('returns what it got and records the gaps', async () => {
    const subject = exec(kind =>
      kind === 'detect'
        ? { stdout: 'Linux' }
        : { stdout: 'os=Linux\nuptime=500\nload=0.5 0.4 0.3\nmem=\n' },
    )
    const outcome = await runInspectorProbe(subject, options)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.result.metrics.uptimeSeconds).toBe(500)
    expect(outcome.result.metrics.memoryUsedBytes).toBeNull()
  })

  it('records the time it was observed', async () => {
    const subject = exec(kind =>
      kind === 'detect' ? { stdout: 'Linux' } : { stdout: 'os=Linux\n' },
    )
    const outcome = await runInspectorProbe(subject, {
      ...options,
      now: () => 42_000,
    })
    expect(outcome.ok && outcome.result.observedAt).toBe(42_000)
  })

  it('records which fixed commands produced it', async () => {
    const subject = exec(kind =>
      kind === 'detect'
        ? { stdout: 'Linux', command: 'uname -s' }
        : { stdout: 'os=Linux\n', command: 'fixed-linux-script' },
    )
    const outcome = await runInspectorProbe(subject, options)
    expect(outcome.ok && outcome.result.source).toEqual([
      'uname -s',
      'fixed-linux-script',
    ])
    expect(outcome.ok && outcome.result.platform).toBe('linux')
    expect(outcome.ok && outcome.result.metricSources?.memory).toBe('free -b')
  })

  it('never claims a CPU reading it did not sample', async () => {
    const subject = exec(kind =>
      kind === 'detect' ? { stdout: 'Linux' } : { stdout: 'os=Linux\n' },
    )
    const outcome = await runInspectorProbe(subject, options)
    expect(outcome.ok && outcome.result.metrics.cpuPercent).toBeNull()
    expect(outcome.ok && outcome.result.samplingWindowMs).toBeNull()
  })
})

describe('the probe is a fixed intent with no interpolation', () => {
  it('passes only the known probe kinds, never data derived from input', async () => {
    const seen: InspectorProbeKind[] = []
    const subject: InspectorExec = {
      exec: vi.fn(async (_sessionId, requestId, probeKind: InspectorProbeKind) => {
        expect(requestId).toBe('req-1')
        seen.push(probeKind)
        return probeKind === 'detect'
          ? { stdout: 'Linux', stderr: '', exitCode: 0, command: 'uname -s' }
          : {
              stdout: 'os=Linux\n',
              stderr: '',
              exitCode: 0,
              command: 'fixed-linux',
            }
      }),
    }
    await runInspectorProbe(subject, {
      ...options,
      hostId: 'host-with-quotes\'; rm -rf /',
    })
    expect(seen).toEqual(['detect', 'linux'])
  })
})

describe('platform detection fallbacks', () => {
  it('reports an unknown platform rather than guessing', async () => {
    const subject = exec(kind => {
      if (kind === 'detect') return { stdout: 'FreeBSD\n' }
      return { stdout: '', stderr: 'must not run', exitCode: 1 }
    })
    const outcome = await runInspectorProbe(subject, options)

    expect(outcome).toMatchObject({
      ok: false,
      reason: 'unsupported-platform',
      platform: 'FreeBSD',
    })
    expect(subject.exec).toHaveBeenCalledTimes(1)
  })

  it('falls back to cmd /c ver when uname produces nothing', async () => {
    const subject = exec(kind => {
      if (kind === 'detect') {
        return { stdout: '', stderr: 'uname not found', exitCode: 127 }
      }
      if (kind === 'detect-windows') {
        return {
          stdout: 'Microsoft Windows [Version 10.0.19045.3803]\n',
          command: 'cmd /c ver',
        }
      }
      return {
        stdout: 'os=Microsoft Windows 11 Pro\nuptime=3600\n',
        command: 'powershell -EncodedCommand …',
      }
    })
    const outcome = await runInspectorProbe(subject, options)

    expect(outcome).toMatchObject({
      ok: true,
      result: { platform: 'windows' },
    })
    expect(subject.exec).toHaveBeenNthCalledWith(
      1,
      'tab-1',
      'req-1',
      'detect',
      expect.any(Number),
    )
    expect(subject.exec).toHaveBeenNthCalledWith(
      2,
      'tab-1',
      'req-1',
      'detect-windows',
      expect.any(Number),
    )
    expect(subject.exec).toHaveBeenNthCalledWith(
      3,
      'tab-1',
      'req-1',
      'windows',
      expect.any(Number),
    )
  })
})

describe('the linux uptime field', () => {
  it('parses the integer into seconds', () => {
    const { metrics } = parseProbeOutput('os=Linux\nuptime=12345\n', 'linux')
    expect(metrics.uptimeSeconds).toBe(12345)
  })
})
