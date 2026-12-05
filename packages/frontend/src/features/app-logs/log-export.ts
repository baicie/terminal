import { scrubSecrets } from '@/features/terminal/services/redact-secrets'
import {
  logEntryKey,
  type LogEntry,
  type LogLevelName,
  type LogSource,
} from './log-entry'

export interface LogExportOptions {
  hideIdentifiers?: boolean
  hidePaths?: boolean
}

export interface ProjectedLogEntry {
  source: LogSource
  id: string
  observedAt: number | null
  hostId: string | null
  hostName: string | null
  username: string | null
  sessionId: string | null
  level: LogLevelName
  summary: string
  paths: string[]
  detail: string | null
}

function maskLiteral(text: string, value: string | null | undefined): string {
  if (!value) return text
  return text.split(value).join('[redacted]')
}

/**
 * The single projection used by the detail view, copy and export.
 *
 * The source summaries are already allowlisted, but this runs `scrubSecrets`
 * again because a line that was safe in a list can become part of a shared
 * file. Identifier and path hiding are applied to both structured fields and
 * their literal occurrences in the summary.
 */
export function projectLogEntry(
  entry: LogEntry,
  options: LogExportOptions = {},
): ProjectedLogEntry {
  const paths = (entry.paths ?? []).map(path => scrubSecrets(path))
  let summary = scrubSecrets(entry.summary)
  let hostName = entry.hostName ? scrubSecrets(entry.hostName) : null
  let username = entry.username ? scrubSecrets(entry.username) : null
  let detail = entry.detail ? scrubSecrets(entry.detail) : null

  if (options.hideIdentifiers) {
    summary = maskLiteral(summary, entry.hostName)
    summary = maskLiteral(summary, entry.username)
    summary = maskLiteral(summary, entry.hostId)
    summary = maskLiteral(summary, entry.sessionId)
    detail = detail ? maskLiteral(detail, entry.hostName) : detail
    detail = detail ? maskLiteral(detail, entry.username) : detail
    detail = detail ? maskLiteral(detail, entry.hostId) : detail
    detail = detail ? maskLiteral(detail, entry.sessionId) : detail
    hostName = null
    username = null
  }

  if (options.hidePaths) {
    for (const path of entry.paths ?? []) {
      summary = maskLiteral(summary, path)
      detail = detail ? maskLiteral(detail, path) : detail
    }
  }

  return {
    source: entry.source,
    id: entry.id,
    observedAt: entry.observedAt,
    hostId: options.hideIdentifiers ? null : entry.hostId,
    hostName,
    username,
    sessionId: options.hideIdentifiers ? null : entry.sessionId,
    level: entry.level,
    summary,
    paths: options.hidePaths ? [] : paths,
    detail,
  }
}

/**
 * Build JSON Lines from a fixed snapshot and an explicit selection.
 *
 * The caller passes the array it froze when the export preview opened, so rows
 * added or filtered after that point cannot join the file.
 */
export function buildLogExportLines(
  snapshot: readonly LogEntry[],
  selectedKeys: ReadonlySet<string>,
  options: LogExportOptions = {},
): { lines: string[]; count: number } {
  const selected = snapshot
    .filter(entry => selectedKeys.has(logEntryKey(entry)))
    .map(entry => projectLogEntry(entry, options))
  return {
    lines: selected.map(entry => JSON.stringify(entry)),
    count: selected.length,
  }
}
