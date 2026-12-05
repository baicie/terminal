import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LogEntry } from '@/features/app-logs/log-entry'
import type {
  LogExportFileService,
  LogExportSession,
} from '@/features/app-logs/log-export-file'
import { LogExportButton } from './log-export-button'
import { LogExportDialog } from './log-export-dialog'

class FakeExportFileService implements LogExportFileService {
  files = new Map<string, string>()
  commits: string[] = []
  cancelled: string[] = []
  private sessions = new Map<string, { path: string; content: string }>()
  private sequence = 0

  async begin(): Promise<LogExportSession | null> {
    const id = `session-${(this.sequence += 1)}`
    const path = '/tmp/logs.jsonl'
    this.sessions.set(id, { path, content: '' })
    return { id, path }
  }

  async write(sessionId: string, chunk: string): Promise<number> {
    const session = this.sessions.get(sessionId)
    if (!session) throw new Error('unknown export session')
    session.content += chunk
    return new TextEncoder().encode(chunk).byteLength
  }

  async finish(sessionId: string): Promise<string> {
    const session = this.sessions.get(sessionId)
    if (!session) throw new Error('unknown export session')
    this.files.set(session.path, session.content)
    this.sessions.delete(sessionId)
    this.commits.push(session.path)
    return session.path
  }

  async cancel(sessionId: string): Promise<void> {
    this.cancelled.push(sessionId)
    this.sessions.delete(sessionId)
  }
}

function entry(
  id: string,
  summary: string,
  source: LogEntry['source'] = 'connection',
): LogEntry {
  return {
    source,
    id,
    observedAt: 100,
    hostId: null,
    sessionId: null,
    level: 'info',
    summary,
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

describe('L4 — export preview and explicit selection', () => {
  it('exports exactly the checked rows', async () => {
    const service = new FakeExportFileService()
    render(
      <LogExportDialog
        open
        onOpenChange={vi.fn()}
        snapshot={[entry('a', 'first row'), entry('b', 'second row')]}
        scopeLabel="Connection"
        fileService={service}
      />,
    )

    expect(screen.getByText('2 of 2 rows selected')).toBeTruthy()
    const checkboxes = screen.getAllByRole('checkbox')
    fireEvent.click(checkboxes[2])
    expect(screen.getByText(/1 of 2 rows selected/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Export 1' }))

    await waitFor(() => {
      expect(service.commits).toEqual(['/tmp/logs.jsonl'])
    })
    const lines = (service.files.get('/tmp/logs.jsonl') ?? '')
      .trim()
      .split('\n')
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0]).id).toBe('b')
  })

  it('starts a session export with nothing selected and requires explicit checks', () => {
    render(
      <LogExportDialog
        open
        onOpenChange={vi.fn()}
        snapshot={[entry('s1', 'session marker', 'session')]}
        scopeLabel="Session"
        requireExplicitSelection
        fileService={new FakeExportFileService()}
      />,
    )

    expect(
      screen.getByText(
        'Session text is excluded unless you explicitly select the lines below.',
      ),
    ).toBeTruthy()
    const disabled = screen.getByRole('button', {
      name: 'Export 0',
    }) as HTMLButtonElement
    expect(disabled.disabled).toBe(true)

    fireEvent.click(screen.getAllByRole('checkbox')[2])
    expect(screen.getByRole('button', { name: 'Export 1' })).toBeTruthy()
  })

  it('applies identifier and path hiding to the exported JSON', async () => {
    const service = new FakeExportFileService()
    const sensitive: LogEntry = {
      ...entry('a', 'SSH server.example · alice · /home/alice/key'),
      hostId: 'host-1',
      hostName: 'server.example',
      username: 'alice',
      sessionId: 'session-1',
      paths: ['/home/alice/key'],
    }
    render(
      <LogExportDialog
        open
        onOpenChange={vi.fn()}
        snapshot={[sensitive]}
        scopeLabel="Connection"
        fileService={service}
      />,
    )

    const checkboxes = screen.getAllByRole('checkbox')
    fireEvent.click(checkboxes[0])
    fireEvent.click(checkboxes[1])
    fireEvent.click(screen.getByRole('button', { name: 'Export 1' }))

    await waitFor(() => {
      expect(service.commits).toEqual(['/tmp/logs.jsonl'])
    })
    const exported = JSON.parse(
      (service.files.get('/tmp/logs.jsonl') ?? '').trim(),
    )
    expect(exported).toMatchObject({
      hostId: null,
      hostName: null,
      username: null,
      sessionId: null,
      paths: [],
    })
    expect(exported.summary).not.toContain('server.example')
    expect(exported.summary).not.toContain('alice')
    expect(exported.summary).not.toContain('/home/alice/key')
  })

  it('keeps the frozen snapshot when the live entries change', () => {
    const service = new FakeExportFileService()
    const { rerender } = render(
      <LogExportButton
        entries={[entry('a', 'first row'), entry('b', 'second row')]}
        scopeLabel="Connection"
        fileService={service}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Export (2)' }))
    expect(screen.getByText('2 of 2 rows selected')).toBeTruthy()

    rerender(
      <LogExportButton
        entries={[
          entry('a', 'first row'),
          entry('b', 'second row'),
          entry('c', 'late row'),
        ]}
        scopeLabel="Transfer"
        fileService={service}
      />,
    )

    expect(screen.queryByText('late row')).toBeNull()
    expect(screen.getByText('2 of 2 rows selected')).toBeTruthy()
    expect(screen.getByText(/from Connection/)).toBeTruthy()
  })
})
