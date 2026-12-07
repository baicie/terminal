import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/locales'
import type { ProbeResult } from '@/features/inspector/server-inspector'

const probeMock = vi.fn()

const execMock = vi.fn()
vi.mock('@/features/inspector/tauri-inspector-exec', () => ({
  tauriInspectorExec: {
    exec: (...args: unknown[]) => execMock(...args),
    cancelLast: vi.fn(() => Promise.resolve()),
  },
}))

vi.mock('@/features/inspector/inspector-probe', () => ({
  runInspectorProbe: (...args: unknown[]) => probeMock(...args),
}))

import { ServerResourcePanel } from './ServerResourcePanel'

function result(): ProbeResult {
  return {
    hostId: 'host-a',
    sessionId: 'session-a',
    observedAt: 1_796_342_410_000,
    ttlMs: 60_000,
    source: ['uname -s', 'probe'],
    samplingWindowMs: null,
    metrics: {
      load1: 0,
      load5: 0.1,
      load15: 0.2,
      uptimeSeconds: 90_000,
      memoryUsedBytes: 512,
      memoryTotalBytes: 1024,
      diskUsedBytes: 768,
      diskTotalBytes: 1024,
      cpuPercent: null,
      os: 'Linux',
    },
    notes: [],
  }
}

beforeEach(async () => {
  execMock.mockReset()
  execMock.mockImplementation(async (_id: string, command: string) =>
    command === 'uname -s'
      ? { stdout: 'Linux\n', stderr: '', exitCode: 0 }
      : {
          stdout:
            'os=Linux\nuptime=90000\nload=0.00 0.10 0.20\nmem=1024 512\ndisk=1024 768\n',
          stderr: '',
          exitCode: 0,
        },
  )
  probeMock.mockReset()
  probeMock.mockImplementation(async (exec: { exec: Function }) => {
    const detected = await exec.exec('session-a', 'uname -s', 4_000)
    const probed = await exec.exec('session-a', 'probe', 8_000)
    return detected.stdout === 'Linux\n' && probed.stdout.includes('mem=')
      ? { ok: true, result: result() }
      : { ok: false, reason: 'failed', message: 'stub probe failed' }
  })
  await i18n.changeLanguage('en')
})

describe('server resource GenUI panel', () => {
  it('mounts the WC and displays the real probe projection', async () => {
    render(
      <ServerResourcePanel
        hostId="host-a"
        sessionId="session-a"
        hostLabel="prod-a"
      />,
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'View server resources' }),
    )
    expect(await screen.findByTestId('genui-resource-card')).toBeTruthy()
    await waitFor(() => {
      expect(screen.getByTestId('genui-resource-card').textContent).toContain(
        'prod-a',
      )
    })
    await waitFor(() => {
      expect(screen.getByTestId('genui-resource-card').textContent).toContain(
        '50',
      )
    })
    expect(probeMock).toHaveBeenCalledTimes(1)
    expect(execMock).toHaveBeenCalledTimes(2)
  })

  it('disables the entry when no backend SSH session exists', () => {
    render(
      <ServerResourcePanel hostId={null} sessionId={null} hostLabel={null} />,
    )
    expect(
      (
        screen.getByRole('button', {
          name: 'View server resources',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true)
    expect(
      screen.getByText('Connect an SSH host to inspect its resources.'),
    ).toBeTruthy()
  })

  it('keeps the card open and follows a switch to another host', async () => {
    const { rerender } = render(
      <ServerResourcePanel
        hostId="host-a"
        sessionId="session-a"
        hostLabel="prod-a"
      />,
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'View server resources' }),
    )
    expect(await screen.findByTestId('genui-resource-card')).toBeTruthy()

    /*
     * The old panel keyed its open state on the target, so switching hosts closed the
     * card and the user had to reopen it on every machine. The card must instead
     * remount for the new target; the previous controller is disposed with the old key.
     */
    rerender(
      <ServerResourcePanel
        hostId="host-b"
        sessionId="session-b"
        hostLabel="prod-b"
      />,
    )
    expect(await screen.findByTestId('genui-resource-card')).toBeTruthy()
    await waitFor(() => {
      expect(screen.getByTestId('genui-resource-card').textContent).toContain(
        'prod-b',
      )
    })
  })
})
