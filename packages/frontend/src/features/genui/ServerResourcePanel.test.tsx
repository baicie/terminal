import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/locales'
import type { ProbeResult } from '@/features/inspector/server-inspector'

const probeMock = vi.fn()

vi.mock('@/features/inspector/tauri-inspector-exec', () => ({
  tauriInspectorExec: {
    exec: vi.fn(),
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
  probeMock.mockReset()
  probeMock.mockResolvedValue({ ok: true, result: result() })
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
})
