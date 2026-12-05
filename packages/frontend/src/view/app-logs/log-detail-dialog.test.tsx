import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LogEntry } from '@/features/app-logs/log-entry'
import { LogDetailDialog } from './log-detail-dialog'

const SECRET = 'password hunter2'

function entry(): LogEntry {
  return {
    source: 'connection',
    id: 'selected-entry',
    observedAt: 100,
    hostId: 'host-1',
    hostName: 'server.example',
    username: 'alice',
    sessionId: 'session-1',
    level: 'error',
    summary: `SSH server.example · alice · ${SECRET}`,
    detail: `raw error ${SECRET}`,
    paths: ['/home/alice/key'],
  }
}

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  })
})

describe('L4 — log detail and copy', () => {
  it('re-sanitizes the selected entry and copies only that entry', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    render(<LogDetailDialog entry={entry()} onClose={vi.fn()} />)

    const summary = screen.getByTestId('log-detail-summary')
    expect(summary.textContent).not.toContain('hunter2')
    expect(summary.textContent).toContain('[redacted]')
    expect(document.body.textContent).not.toContain('hunter2')

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1)
    })
    const copied = String(writeText.mock.calls[0][0])
    expect(copied).not.toContain('hunter2')
    expect(JSON.parse(copied)).toMatchObject({
      id: 'selected-entry',
      summary: expect.stringContaining('[redacted]'),
    })
  })

  it('renders the same detail in a sheet on a narrow window', () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    })
    render(<LogDetailDialog entry={entry()} onClose={vi.fn()} />)

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByTestId('log-detail-summary')).toBeTruthy()
  })
})
