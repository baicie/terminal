import { describe, expect, it } from 'vitest'
import { LOG_BUFFER_MAX_ENTRIES } from './log-limits'
import { sessionLinesToLogEntries } from './session-log-lines'

describe('L3 — session lines to log entries', () => {
  it('keeps order, binds the session, and marks the time unknown', () => {
    const entries = sessionLinesToLogEntries(
      [
        { index: 4, text: 'first marker' },
        { index: 5, text: 'second marker' },
      ],
      'session-a',
    )

    expect(entries.map(entry => entry.summary)).toEqual([
      'first marker',
      'second marker',
    ])
    expect(entries.map(entry => entry.id)).toEqual(['line-4', 'line-5'])
    expect(entries[0]).toMatchObject({
      source: 'session',
      sessionId: 'session-a',
      observedAt: null,
      level: null,
    })
  })

  it('redacts a secret sentinel and keeps a redraw on the same id', () => {
    const entries = sessionLinesToLogEntries(
      [{ index: 7, text: 'password hunter2 rejected' }],
      'session-a',
    )
    expect(entries[0].id).toBe('line-7')
    expect(entries[0].summary).not.toContain('hunter2')
    expect(entries[0].summary).toContain('[redacted]')

    const redrawn = sessionLinesToLogEntries(
      [{ index: 7, text: 'retry succeeded' }],
      'session-a',
    )
    expect(redrawn[0].id).toBe(entries[0].id)
    expect(redrawn[0].summary).toBe('retry succeeded')
  })

  it('keeps the newest bounded rows and skips blank lines', () => {
    const lines = Array.from(
      { length: LOG_BUFFER_MAX_ENTRIES + 20 },
      (_, index) => ({
        index,
        text: index === 5 ? '' : `line-${index}`,
      }),
    )
    const entries = sessionLinesToLogEntries(lines, 'session-a')

    expect(entries).toHaveLength(LOG_BUFFER_MAX_ENTRIES)
    expect(entries[0].summary).toBe(
      `line-${lines.length - LOG_BUFFER_MAX_ENTRIES}`,
    )
    expect(entries.at(-1)?.summary).toBe(`line-${lines.length - 1}`)
  })

  it('truncates an oversized line on a UTF-8 boundary', () => {
    const entries = sessionLinesToLogEntries(
      [{ index: 0, text: '😀'.repeat(10_000) }],
      'session-a',
    )
    const bytes = new TextEncoder().encode(entries[0].summary).byteLength
    expect(bytes).toBeLessThanOrEqual(16 * 1024)
    expect(entries[0].summary.endsWith('…')).toBe(true)
  })
})
