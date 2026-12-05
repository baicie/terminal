import { describe, expect, it } from 'vitest'
import type { LogEntry } from './log-entry'
import { buildLogExportLines, projectLogEntry } from './log-export'

function entry(overrides: Partial<LogEntry> = {}): LogEntry {
  return {
    source: 'connection',
    id: 'connection-1',
    observedAt: 100,
    hostId: 'host-1',
    hostName: 'server.example',
    username: 'alice',
    sessionId: 'session-1',
    level: 'error',
    summary:
      'SSH server.example · alice · password hunter2 rejected · /home/alice/key',
    detail: 'raw error: password hunter2',
    paths: ['/home/alice/key'],
    ...overrides,
  }
}

describe('L4 — the log export projection', () => {
  it('re-sanitizes secrets in summary and paths', () => {
    const projected = projectLogEntry(entry())
    expect(projected.summary).not.toContain('hunter2')
    expect(projected.summary).toContain('[redacted]')
    expect(projected.detail).not.toContain('hunter2')
    expect(projected.paths.join(' ')).not.toContain('hunter2')
  })

  it('can hide host, user and session identifiers', () => {
    const projected = projectLogEntry(entry(), { hideIdentifiers: true })
    expect(projected.hostId).toBeNull()
    expect(projected.sessionId).toBeNull()
    expect(projected.hostName).toBeNull()
    expect(projected.username).toBeNull()
    expect(projected.summary).not.toContain('server.example')
    expect(projected.summary).not.toContain('alice')
  })

  it('can hide file paths and their summary occurrences', () => {
    const projected = projectLogEntry(entry(), { hidePaths: true })
    expect(projected.paths).toEqual([])
    expect(projected.summary).not.toContain('/home/alice/key')
  })

  it('exports only the explicit selection and counts those rows', () => {
    const first = entry({ id: 'first' })
    const second = entry({ id: 'second', summary: 'second row' })
    const { lines, count } = buildLogExportLines(
      [first, second],
      new Set(['connection:second']),
    )

    expect(count).toBe(1)
    expect(lines).toHaveLength(1)
    expect(lines[0]).not.toContain('hunter2')
    expect(JSON.parse(lines[0])).toMatchObject({
      id: 'second',
      summary: 'second row',
    })
  })

  it('does not include rows added after the snapshot was frozen', () => {
    const snapshot = [entry({ id: 'first' })]
    const { lines, count } = buildLogExportLines(
      snapshot,
      new Set(['connection:first']),
    )
    snapshot.push(entry({ id: 'late' }))

    expect(count).toBe(1)
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0]).id).toBe('first')
  })
})
