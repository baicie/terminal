import { describe, expect, it, vi } from 'vitest'
import {
  createAppLogBuffer,
  truncateUtf8,
  utf8Bytes,
} from './bounded-log-buffer'

describe('L2 — bounded App Log buffer', () => {
  it('keeps the newest rows and evicts by row count first', () => {
    const buffer = createAppLogBuffer({ maxEntries: 3 })
    for (let index = 1; index <= 5; index += 1) {
      buffer.add({
        level: 'info',
        summary: `entry-${index}`,
        observedAt: index,
      })
    }

    expect(buffer.snapshot().map(entry => entry.summary)).toEqual([
      'entry-5',
      'entry-4',
      'entry-3',
    ])
  })

  it('evicts the oldest rows when the byte budget is crossed', () => {
    const buffer = createAppLogBuffer({
      maxEntries: 100,
      maxBytes: 20,
      maxEntryBytes: 50,
    })
    buffer.add({ level: 'info', summary: '12345678' })
    buffer.add({ level: 'info', summary: 'abcdefgh' })
    buffer.add({ level: 'info', summary: 'ABCDEFGH' })

    expect(buffer.snapshot().map(entry => entry.summary)).toEqual([
      'ABCDEFGH',
      'abcdefgh',
    ])
  })

  it('marks an oversized single row and cuts on UTF-8 boundaries', () => {
    const buffer = createAppLogBuffer({
      maxEntries: 10,
      maxBytes: 1024,
      maxEntryBytes: 16,
    })
    const entry = buffer.add({
      level: 'warn',
      summary: '错误😀'.repeat(10),
    })

    expect(entry).not.toBeNull()
    expect(utf8Bytes(entry!.summary)).toBeLessThanOrEqual(16)
    expect(entry!.summary.endsWith('…')).toBe(true)
    expect(() =>
      new TextDecoder('utf-8', { fatal: true }).decode(
        new TextEncoder().encode(entry!.summary),
      ),
    ).not.toThrow()
  })

  it('returns a stable snapshot until the contents change', () => {
    const buffer = createAppLogBuffer()
    const first = buffer.snapshot()
    expect(buffer.snapshot()).toBe(first)

    buffer.add({ level: 'info', summary: 'next' })
    expect(buffer.snapshot()).not.toBe(first)
  })

  it('stops notifying after unsubscribe', () => {
    const buffer = createAppLogBuffer()
    const listener = vi.fn()
    const unsubscribe = buffer.subscribe(listener)

    buffer.add({ level: 'info', summary: 'one' })
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    buffer.add({ level: 'info', summary: 'two' })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('ignores additions while disabled and resumes when enabled', () => {
    const buffer = createAppLogBuffer()
    buffer.setEnabled(false)
    expect(buffer.add({ level: 'info', summary: 'hidden' })).toBeNull()
    expect(buffer.snapshot()).toHaveLength(0)

    buffer.setEnabled(true)
    expect(buffer.add({ level: 'info', summary: 'visible' })).not.toBeNull()
    expect(buffer.isEnabled()).toBe(true)
    expect(buffer.snapshot()).toHaveLength(1)
  })

  it('never splits a multi-byte character when truncating', () => {
    const text = '😀'.repeat(10)
    const truncated = truncateUtf8(text, 10)
    expect(utf8Bytes(truncated)).toBeLessThanOrEqual(10)
    expect(truncated).toBe('😀…')
  })
})
