import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Table, TableBody } from '@/components/ui/table'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ConnectionLogRecord } from '@/service/database/types'
import { ConnectionLogRow } from './connection-log-row'

function log(): ConnectionLogRecord {
  return {
    id: 'log-1',
    host_id: 'host-1',
    host_name: 'host',
    host_address: '127.0.0.1',
    username: 'alice',
    connection_type: 'ssh',
    started_at: 1,
    ended_at: 2,
    duration_seconds: 1,
    is_saved: 0,
    notes: null,
    error_message: 'Authentication rejected: password hunter2',
    error_raw: 'server said password hunter2',
  }
}

describe('L4 — connection error redaction', () => {
  it('re-sanitizes the readable and expanded raw error before rendering', () => {
    render(
      <TooltipProvider>
        <Table>
          <TableBody>
            <ConnectionLogRow
              log={log()}
              onToggleSaved={vi.fn()}
              onDelete={vi.fn()}
            />
          </TableBody>
        </Table>
      </TooltipProvider>,
    )

    expect(document.body.textContent).not.toContain('hunter2')
    fireEvent.click(screen.getByRole('button', { name: /Raw/ }))

    expect(document.body.textContent).not.toContain('hunter2')
    expect(document.body.textContent).toContain('[redacted]')
  })
})
