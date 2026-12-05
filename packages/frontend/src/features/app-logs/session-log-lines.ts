import type { TerminalOutputLine } from '@/features/terminal/services/terminal-output-handle'
import { scrubSecrets } from '@/features/terminal/services/redact-secrets'
import { truncateUtf8, utf8Bytes } from './bounded-log-buffer'
import type { LogEntry } from './log-entry'
import {
  LOG_BUFFER_MAX_BYTES,
  LOG_BUFFER_MAX_ENTRIES,
  LOG_BUFFER_MAX_ENTRY_BYTES,
} from './log-limits'

/**
 * Convert the already-parsed xterm lines into the bounded session log view.
 *
 * The physical line index is the id: a row redrawn by the shell updates the
 * same entry instead of appending a duplicate. Terminal lines have no source
 * timestamp, so `observedAt` stays null rather than pretending the moment the
 * user opened the logs page is when the output happened.
 */
export function sessionLinesToLogEntries(
  lines: readonly TerminalOutputLine[],
  sessionId: string | null,
): LogEntry[] {
  const entries: LogEntry[] = []
  let totalBytes = 0

  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]
    const text = line.text.trimEnd()
    if (text === '') continue
    if (entries.length >= LOG_BUFFER_MAX_ENTRIES) break

    const summary = truncateUtf8(scrubSecrets(text), LOG_BUFFER_MAX_ENTRY_BYTES)
    if (summary === '') continue
    const size = utf8Bytes(summary)
    if (totalBytes + size > LOG_BUFFER_MAX_BYTES) break

    entries.push({
      source: 'session',
      id: `line-${line.index}`,
      observedAt: null,
      hostId: null,
      sessionId,
      level: null,
      summary,
    })
    totalBytes += size
  }

  return entries.reverse()
}
