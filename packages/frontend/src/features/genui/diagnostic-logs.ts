import type { LogLine } from '@/features/inspector/diagnostic'

export type LogDisplayLevel = 'debug' | 'info' | 'warn' | 'error'

export type DiagnosticLogEntry = {
  id: string
  text: string
  level: LogDisplayLevel
}

export interface DiagnosticLogDigest {
  entries: DiagnosticLogEntry[]
  uniqueCount: number
  errorCount: number
  warnCount: number
  infoCount: number
  debugCount: number
}

interface LogGroup {
  id: string
  timestamp: string | null
  level: LogDisplayLevel
  process: string | null
  subsystem: string | null
  message: string
  count: number
  first: number
}

const LEVEL_RANK: Record<LogDisplayLevel, number> = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
}

/**
 * Collapse repeated host messages so the narrow AI dock shows the signal, not
 * hundreds of identical lines. Each group keeps its first timestamp and the
 * number of occurrences.
 */
export function digestLogs(lines: readonly LogLine[]): DiagnosticLogDigest {
  const groups = new Map<string, LogGroup>()
  let errorCount = 0
  let warnCount = 0
  let infoCount = 0
  let debugCount = 0

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const level = displayLevel(line.level)
    if (level === 'error') errorCount += 1
    else if (level === 'warn') warnCount += 1
    else if (level === 'debug') debugCount += 1
    else infoCount += 1

    const process = clean(line.process)
    const subsystem = clean(line.subsystem)
    const message = (line.message ?? line.text).trim()
    const key = [level, process ?? '', subsystem ?? '', message].join('\u0000')
    const existing = groups.get(key)
    if (existing) {
      existing.count += 1
      continue
    }
    groups.set(key, {
      id: line.id,
      timestamp: line.timestamp,
      level,
      process,
      subsystem,
      message,
      count: 1,
      first: index,
    })
  }

  const sorted = [...groups.values()].sort(
    (left, right) =>
      LEVEL_RANK[left.level] - LEVEL_RANK[right.level] ||
      right.count - left.count ||
      left.first - right.first,
  )
  return {
    entries: sorted.map(group => ({
      id: group.id,
      level: group.level,
      text: formatGroup(group),
    })),
    uniqueCount: sorted.length,
    errorCount,
    warnCount,
    infoCount,
    debugCount,
  }
}

function formatGroup(group: LogGroup): string {
  const time = group.timestamp ? shortTime(group.timestamp) : ''
  const level = levelLetter(group.level)
  const process = group.process ? ' ' + group.process : ''
  const count = group.count > 1 ? ' ×' + String(group.count) : ''
  const header = [time, level].filter(Boolean).join(' ') + process + count
  const subsystem = group.subsystem ? '[' + group.subsystem + '] ' : ''
  return header + '\n' + subsystem + group.message
}

function levelLetter(level: LogDisplayLevel): string {
  if (level === 'error') return 'E'
  if (level === 'warn') return 'W'
  if (level === 'debug') return 'D'
  return 'I'
}

function displayLevel(level: LogLine['level']): LogDisplayLevel {
  return level === 'unknown' ? 'info' : level
}

function shortTime(value: string): string {
  const match = /^\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2}:\d{2}(?:\.\d+)?)/.exec(
    value,
  )
  return match?.[1] ?? value
}

function clean(value: string | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}
