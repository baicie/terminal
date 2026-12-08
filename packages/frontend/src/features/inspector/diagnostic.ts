import type { ProbePlatform } from './server-inspector'

/** A read-only diagnostic view. It never accepts a command from the caller. */
export type DiagnosticView = 'processes' | 'logs'
export type DiagnosticProbeKind =
  | 'linux-processes'
  | 'macos-processes'
  | 'windows-processes'
  | 'linux-logs'
  | 'macos-logs'
  | 'windows-logs'

export interface ProcessRow {
  id: string
  pid: number
  name: string
  cpuPercent: number | null
  memoryBytes: number | null
  state: string
}

export interface LogLine {
  id: string
  timestamp: string | null
  level: 'debug' | 'info' | 'warn' | 'error' | 'unknown'
  text: string
  /** Process that emitted the line, when the host format exposes it. */
  process?: string
  /** Subsystem/category prefix, when the host format exposes it. */
  subsystem?: string
  /** Message without the timestamp, level, process and subsystem prefixes. */
  message?: string
}

export interface DiagnosticSnapshot {
  hostId: string
  sessionId: string
  platform: ProbePlatform
  observedAt: number
  view: DiagnosticView
  ttlMs: number
  source: string[]
  truncated: boolean
  notes: string[]
  processes?: ProcessRow[]
  logs?: LogLine[]
}

export const MAX_PROCESS_ROWS = 100
export const MAX_LOG_LINES = 200
export const MAX_LOG_LINE_BYTES = 2 * 1024
export const MAX_LOG_BYTES = 32 * 1024

interface ParsedProcess {
  pid: number
  name: string
  cpuPercent: number | null
  memoryBytes: number | null
  state: string
}

interface ParsedLogBody {
  process?: string
  subsystem?: string
  message: string
  macLevel?: LogLine['level']
}

const MACOS_LOG_BODY =
  /^(?:\[[^\]]+\]\s+)?([A-Z][A-Za-z]?)\s+([^\s[]+)\[\d+(?::[0-9a-fA-F]+)?\]\s+(?:\[([^\]]+)\]\s*)?([\s\S]*)$/
const SYSLOG_LOG_BODY =
  /^([^\s]+)\s+([^\s[]+)\[(\d+)\]:\s*([\s\S]*)$/
const SYSLOG_COLON_BODY = /^([^\s]+)\s+([^:\s]+):\s*([\s\S]*)$/

export function parseProcessOutput(
  output: string,
  platform: ProbePlatform,
): { processes: ProcessRow[]; truncated: boolean; notes: string[] } {
  const processes: ProcessRow[] = []
  const notes = new Set<string>()
  let truncated = false
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed.length === 0) continue
    if (processes.length >= MAX_PROCESS_ROWS) {
      truncated = true
      break
    }
    const parsed =
      platform === 'windows'
        ? parseWindowsProcess(trimmed)
        : parseUnixProcess(trimmed)
    if (parsed === null) continue
    processes.push({
      id: 'process-' + parsed.pid,
      ...parsed,
    })
  }
  if (platform === 'windows') {
    notes.add('Windows reports cumulative CPU seconds; cpuPercent is unavailable')
  }
  return { processes, truncated, notes: [...notes] }
}

export function parseLogOutput(
  output: string,
  platform: ProbePlatform,
): { logs: LogLine[]; truncated: boolean; notes: string[] } {
  const logs: LogLine[] = []
  const notes = new Set<string>()
  let truncated = false
  let totalBytes = 0
  for (const line of output.split(/\r?\n/)) {
    if (line.trim().length === 0) continue
    if (logs.length >= MAX_LOG_LINES) {
      truncated = true
      break
    }
    const parsed = parseLogLine(line, platform)
    const text = truncateUtf8Bytes(parsed.text, MAX_LOG_LINE_BYTES)
    const message = parsed.message
      ? truncateUtf8Bytes(parsed.message, MAX_LOG_LINE_BYTES)
      : undefined
    const bytes = new TextEncoder().encode(text).byteLength
    if (totalBytes + bytes > MAX_LOG_BYTES) {
      truncated = true
      break
    }
    totalBytes += bytes
    logs.push({
      id: 'log-' + logs.length,
      timestamp: parsed.timestamp,
      level: parsed.level,
      text,
      ...(parsed.process ? { process: parsed.process } : {}),
      ...(parsed.subsystem ? { subsystem: parsed.subsystem } : {}),
      ...(message !== undefined ? { message } : {}),
    })
  }
  if (logs.length === 0) notes.add('The host returned no readable log entries')
  if (truncated) notes.add('Log output was truncated at the host boundary')
  return { logs, truncated, notes: [...notes] }
}

export function truncateUtf8Bytes(text: string, maxBytes: number): string {
  const encoder = new TextEncoder()
  const bytes = encoder.encode(text)
  if (bytes.byteLength <= maxBytes) return text
  let end = maxBytes
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end -= 1
  return new TextDecoder().decode(bytes.slice(0, end))
}

export function diagnosticProbeKind(
  platform: ProbePlatform,
  view: DiagnosticView,
): DiagnosticProbeKind {
  const prefix = platform === 'darwin' ? 'macos' : platform
  return `${prefix}-${view}` as DiagnosticProbeKind
}

function parseUnixProcess(line: string): ParsedProcess | null {
  const parts = line.split(/\s+/)
  if (parts.length < 5) return null
  const pid = Number(parts[0])
  const cpu = Number(parts[1])
  const rss = Number(parts[2])
  if (!Number.isFinite(pid) || !Number.isFinite(rss)) return null
  const name = parts.slice(4).join(' ').trim()
  if (name.length === 0) return null
  return {
    pid,
    name,
    cpuPercent: Number.isFinite(cpu) ? cpu : null,
    memoryBytes: rss >= 0 ? rss * 1024 : null,
    state: parts[3] ?? '',
  }
}

function parseWindowsProcess(line: string): ParsedProcess | null {
  const [rawPid, name, , rawMemory] = line.split('|')
  const pid = Number(rawPid)
  const memory = Number(rawMemory)
  if (!Number.isFinite(pid) || !name?.trim()) return null
  return {
    pid,
    name: name.trim(),
    cpuPercent: null,
    memoryBytes: Number.isFinite(memory) && memory >= 0 ? memory : null,
    state: 'running',
  }
}

function parseLogLine(
  line: string,
  platform: ProbePlatform,
): {
  timestamp: string | null
  level: LogLine['level']
  text: string
  process?: string
  subsystem?: string
  message?: string
} {
  if (platform === 'windows') {
    const parts = line.split('|')
    if (parts.length >= 3) {
      const text = parts.slice(2).join('|').trim()
      return {
        timestamp: parts[0]?.trim() || null,
        level: normalizeLevel(parts[1] ?? ''),
        text,
        message: text,
      }
    }
  }
  const match = line.match(
    /^(\d{4}-\d{2}-\d{2}[T ][0-9:.+-]+Z?|[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2})\s+(.*)$/,
  )
  const text = match?.[2]?.trim() || line.trim()
  const body = parseLogBody(text, platform)
  return {
    timestamp: match?.[1] ?? null,
    level:
      body.macLevel && body.macLevel !== 'unknown'
        ? body.macLevel
        : levelFromText(text),
    text,
    ...(body.process ? { process: body.process } : {}),
    ...(body.subsystem ? { subsystem: body.subsystem } : {}),
    message: body.message,
  }
}

function parseLogBody(text: string, platform: ProbePlatform): ParsedLogBody {
  if (platform === 'darwin') {
    const mac = text.match(MACOS_LOG_BODY)
    if (mac) {
      return {
        process: mac[2],
        ...(mac[3] ? { subsystem: mac[3] } : {}),
        message: mac[4].trim(),
        macLevel: levelFromMacToken(mac[1]),
      }
    }
  }
  if (platform === 'linux') {
    const syslog = text.match(SYSLOG_LOG_BODY)
    if (syslog) {
      return { process: syslog[2], message: syslog[4].trim() }
    }
    const colon = text.match(SYSLOG_COLON_BODY)
    if (colon) {
      return { process: colon[2], message: colon[3].trim() }
    }
  }
  return { message: text }
}

function levelFromMacToken(token: string | undefined): LogLine['level'] {
  if (!token) return 'unknown'
  const normalized = token.toLowerCase()
  if (
    normalized.startsWith('e') ||
    normalized.startsWith('c') ||
    normalized.startsWith('f')
  ) {
    return 'error'
  }
  if (normalized.startsWith('w')) return 'warn'
  if (normalized.startsWith('d')) return 'debug'
  if (
    normalized.startsWith('i') ||
    normalized.startsWith('a') ||
    normalized.startsWith('m')
  ) {
    return 'info'
  }
  return 'unknown'
}

function normalizeLevel(value: string): LogLine['level'] {
  const normalized = value.toLowerCase()
  if (normalized.includes('error') || normalized.includes('critical')) return 'error'
  if (normalized.includes('warn')) return 'warn'
  if (normalized.includes('debug')) return 'debug'
  if (normalized.includes('info')) return 'info'
  return 'unknown'
}

function levelFromText(text: string): LogLine['level'] {
  const normalized = text.toLowerCase()
  if (/\b(error|err|critical|fail|failed)\b/.test(normalized)) return 'error'
  if (/\bwarn(ing)?\b/.test(normalized)) return 'warn'
  if (/\bdebug\b/.test(normalized)) return 'debug'
  if (/\binfo\b/.test(normalized)) return 'info'
  return 'unknown'
}
