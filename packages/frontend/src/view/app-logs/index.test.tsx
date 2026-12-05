import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { appLogBuffer } from '@/features/app-logs/app-log-store'
import { getLogger } from '@/utils/logger'
import type { ConnectionLogRecord } from '@/service/database/types'
import { __resetTerminalOutputPanesForTests } from '@/features/terminal/services/terminal-output-panes'
import { useTransferQueue, type TransferRecord } from '@/store/transfer-queue'
import LogsView from './index'

const mocks = vi.hoisted(() => ({
  getConnectionLogsPage: vi.fn(),
  clearConnectionLogs: vi.fn(),
  toggleConnectionLogSaved: vi.fn(),
  deleteConnectionLog: vi.fn(),
}))

vi.mock('@/service/database', () => mocks)

function log(
  id: string,
  hostName: string,
  startedAt: number,
): ConnectionLogRecord {
  return {
    id,
    host_id: `host-${id}`,
    host_name: hostName,
    host_address: '127.0.0.1',
    username: 'tester',
    connection_type: 'ssh',
    started_at: startedAt,
    ended_at: startedAt + 1000,
    duration_seconds: 1,
    is_saved: 0,
    notes: null,
    error_message: null,
    error_raw: null,
  }
}

function renderView() {
  return render(
    <TooltipProvider>
      <LogsView />
    </TooltipProvider>,
  )
}

function selectSource(
  name: 'All' | 'Connection' | 'Transfer' | 'App' | 'Session',
) {
  const tab = screen.getByRole('tab', { name })
  fireEvent.mouseDown(tab, { button: 0 })
  fireEvent.click(tab)
}

function transfer(
  id: string,
  name: string,
  sessionId: string,
  status: TransferRecord['status'],
): TransferRecord {
  return {
    id,
    kind: 'upload',
    name,
    localPath: `/tmp/${name}`,
    remotePath: `/srv/${name}`,
    sessionId,
    status,
    bytesDone: 100,
    bytesTotal: 100,
    speed: 0,
    startedAt: 300,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  })
  appLogBuffer.clear()
  appLogBuffer.setEnabled(true)
  __resetTerminalOutputPanesForTests()
  useTransferQueue.setState({ transfers: [], panelOpen: false })
  mocks.getConnectionLogsPage.mockResolvedValue({
    items: [],
    nextCursor: null,
  })
  mocks.clearConnectionLogs.mockResolvedValue(undefined)
  mocks.toggleConnectionLogSaved.mockResolvedValue(undefined)
  mocks.deleteConnectionLog.mockResolvedValue(undefined)
})

describe('Logs — L1 pagination and L2 source wiring', () => {
  it('appends the next page with the returned cursor and de-duplicates ids', async () => {
    const first = log('log-1', 'Alpha host', 300)
    const second = log('log-2', 'Beta host', 200)
    const third = log('log-3', 'Gamma host', 100)
    mocks.getConnectionLogsPage
      .mockResolvedValueOnce({
        items: [first, second],
        nextCursor: { startedAt: 200, id: 'log-2' },
      })
      .mockResolvedValueOnce({
        items: [second, third],
        nextCursor: null,
      })

    renderView()

    expect(await screen.findByText('Alpha host')).toBeTruthy()
    expect(screen.getByText('Beta host')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))

    expect(await screen.findByText('Gamma host')).toBeTruthy()
    expect(screen.getAllByText('Beta host')).toHaveLength(1)
    expect(screen.getAllByRole('row')).toHaveLength(4)
    expect(mocks.getConnectionLogsPage).toHaveBeenNthCalledWith(1)
    expect(mocks.getConnectionLogsPage).toHaveBeenNthCalledWith(2, {
      cursor: { startedAt: 200, id: 'log-2' },
    })
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
    })
  })

  it('confirms clearing and states that saved entries are kept', async () => {
    renderView()
    expect(await screen.findByText('No logs yet')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))

    const dialog = screen.getByRole('alertdialog')
    expect(within(dialog).getByText('Clear connection history?')).toBeTruthy()
    expect(
      within(dialog).getByText(
        'Unsaved entries will be deleted. Saved entries are kept.',
      ),
    ).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear' }))

    await waitFor(() => {
      expect(mocks.clearConnectionLogs).toHaveBeenCalledTimes(1)
    })
  })

  it('switches between transfer, app and merged sources', async () => {
    useTransferQueue.setState({
      transfers: [
        transfer('transfer-a', 'config.json', 'session-a', 'done'),
        transfer('transfer-b', 'config.json', 'session-b', 'error'),
      ],
    })
    getLogger().event('transfer.blocked', 500)
    renderView()
    expect(await screen.findByText('No logs yet')).toBeTruthy()

    selectSource('Transfer')
    expect(
      await screen.findByText('Upload config.json · completed · 100/100 bytes'),
    ).toBeTruthy()
    expect(
      screen.getByText('Upload config.json · failed · 100/100 bytes'),
    ).toBeTruthy()
    expect(screen.getAllByTestId('virtual-log-row')).toHaveLength(2)
    expect(screen.getByText('session-a')).toBeTruthy()
    expect(screen.getByText('session-b')).toBeTruthy()

    selectSource('App')
    expect(
      await screen.findByText('A transfer was blocked before it started'),
    ).toBeTruthy()

    selectSource('All')
    expect(
      await screen.findByText('A transfer was blocked before it started'),
    ).toBeTruthy()
    expect(
      screen.getByText('Upload config.json · completed · 100/100 bytes'),
    ).toBeTruthy()
  })

  it('offers session viewing only after an explicit start', async () => {
    renderView()
    expect(await screen.findByText('No logs yet')).toBeTruthy()
    selectSource('Session')

    expect(
      screen.getByText(
        'Session output stays off until you choose an open pane and start viewing.',
      ),
    ).toBeTruthy()
    expect(
      (
        screen.getByRole('button', {
          name: 'Start viewing',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true)
    expect(screen.queryByTestId('virtual-log-row')).toBeNull()
  })

  it('opens the selected connection row and copies only that entry', async () => {
    mocks.getConnectionLogsPage.mockResolvedValue({
      items: [log('selected-log', 'Selected host', 500)],
      nextCursor: null,
    })
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    renderView()

    fireEvent.click(await screen.findByText('Selected host'))
    expect(await screen.findByText('Log entry')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1)
    })
    expect(JSON.parse(String(writeText.mock.calls[0][0])).id).toBe(
      'selected-log',
    )
  })
})
