import { describe, expect, it } from 'vitest'
import {
  MAX_LOG_BYTES,
  MAX_LOG_LINE_BYTES,
  MAX_LOG_LINES,
  MAX_PROCESS_ROWS,
  diagnosticProbeKind,
  parseLogOutput,
  parseProcessOutput,
  truncateUtf8Bytes,
} from './diagnostic'

describe('process parsing', () => {
  it('parses Linux ps rows and converts RSS KiB to bytes', () => {
    const output = [
      '  101  12.5 2048 S sshd',
      '  102   0.0  512 R worker one',
    ].join('\n')
    const parsed = parseProcessOutput(output, 'linux')
    expect(parsed.processes).toEqual([
      {
        id: 'process-101',
        pid: 101,
        name: 'sshd',
        cpuPercent: 12.5,
        memoryBytes: 2048 * 1024,
        state: 'S',
      },
      {
        id: 'process-102',
        pid: 102,
        name: 'worker one',
        cpuPercent: 0,
        memoryBytes: 512 * 1024,
        state: 'R',
      },
    ])
  })

  it('does not invent a CPU percentage on Windows', () => {
    const parsed = parseProcessOutput(
      '42|worker|12.5|2048\n43|sshd||512',
      'windows',
    )
    expect(parsed.processes[0]).toMatchObject({
      id: 'process-42',
      name: 'worker',
      cpuPercent: null,
      memoryBytes: 2048,
      state: 'running',
    })
    expect(parsed.notes).toContain(
      'Windows reports cumulative CPU seconds; cpuPercent is unavailable',
    )
  })

  it('keeps only the first 100 process rows', () => {
    const output = Array.from(
      { length: 120 },
      (_, index) => `${index + 1} 0.0 1 S p${index}`,
    ).join('\n')
    const parsed = parseProcessOutput(output, 'linux')
    expect(parsed.processes).toHaveLength(MAX_PROCESS_ROWS)
    expect(parsed.truncated).toBe(true)
  })
})

describe('log parsing', () => {
  it('parses journal lines and preserves unknown levels', () => {
    const parsed = parseLogOutput(
      [
        '2026-12-08T10:00:00+08:00 host sshd[1]: error: denied',
        '2026-12-08T10:00:01+08:00 host app[2]: something happened',
      ].join('\n'),
      'linux',
    )
    expect(parsed.logs[0]).toMatchObject({
      id: 'log-0',
      timestamp: '2026-12-08T10:00:00+08:00',
      level: 'error',
      process: 'sshd',
      message: 'error: denied',
    })
    expect(parsed.logs[1].level).toBe('unknown')
  })

  it('uses the macOS severity token instead of matching words in messages', () => {
    const parsed = parseLogOutput(
      [
        '2026-12-08 20:36:53.519 E  rapportd[502:12f54d7] [com.apple.amp.mediaremote:XPC] Error Error Domain=x',
        '2026-12-08 20:36:53.520 Df kernel[0:12d5d6b] udp_connection_summary error: 0 so_error: 0',
        '2026-12-08 20:36:53.521 [unknown] A com.apple.WebKit.WebContent[44926:12f19c3] [com.apple.WebKit:Process] hello',
      ].join('\n'),
      'darwin',
    )
    expect(parsed.logs[0]).toMatchObject({
      level: 'error',
      process: 'rapportd',
      subsystem: 'com.apple.amp.mediaremote:XPC',
      message: 'Error Error Domain=x',
    })
    expect(parsed.logs[1]).toMatchObject({
      level: 'debug',
      process: 'kernel',
      message: 'udp_connection_summary error: 0 so_error: 0',
    })
    expect(parsed.logs[2]).toMatchObject({
      level: 'info',
      process: 'com.apple.WebKit.WebContent',
      subsystem: 'com.apple.WebKit:Process',
      message: 'hello',
    })
  })

  it('parses Windows timestamp/level/message rows', () => {
    const parsed = parseLogOutput(
      '2026-12-08T10:00:00Z|Warning|disk nearly full',
      'windows',
    )
    expect(parsed.logs[0]).toMatchObject({
      timestamp: '2026-12-08T10:00:00Z',
      level: 'warn',
      text: 'disk nearly full',
      message: 'disk nearly full',
    })
  })

  it('limits line count, line bytes, total bytes and UTF-8 boundaries', () => {
    const many = parseLogOutput(
      Array.from({ length: MAX_LOG_LINES + 20 }, () => 'line').join('\n'),
      'linux',
    )
    expect(many.logs).toHaveLength(MAX_LOG_LINES)
    expect(many.truncated).toBe(true)

    const long = parseLogOutput('中'.repeat(3000), 'linux')
    expect(
      new TextEncoder().encode(long.logs[0].text).byteLength,
    ).toBeLessThanOrEqual(MAX_LOG_LINE_BYTES)
    expect(long.logs[0].text.endsWith('\uFFFD')).toBe(false)

    const large = parseLogOutput(
      Array.from({ length: MAX_LOG_LINES }, () => 'x'.repeat(300)).join('\n'),
      'linux',
    )
    const total = large.logs.reduce(
      (sum, line) => sum + new TextEncoder().encode(line.text).byteLength,
      0,
    )
    expect(total).toBeLessThanOrEqual(MAX_LOG_BYTES)
    expect(large.truncated).toBe(true)
  })

  it('truncates multibyte text without producing a replacement char', () => {
    expect(truncateUtf8Bytes('中文😀', 4)).toBe('中')
  })
})

describe('diagnostic probe mapping', () => {
  it('maps darwin to the fixed macOS probe names', () => {
    expect(diagnosticProbeKind('darwin', 'processes')).toBe('macos-processes')
    expect(diagnosticProbeKind('darwin', 'logs')).toBe('macos-logs')
    expect(diagnosticProbeKind('windows', 'logs')).toBe('windows-logs')
  })
})
