import type { LogEntry, LogLevelName } from './log-entry'

const encoder = new TextEncoder()
const TRUNCATION_MARKER = '…'
const MARKER_BYTES = encoder.encode(TRUNCATION_MARKER).byteLength

export interface AppLogInput {
  summary: string
  level: Exclude<LogLevelName, null>
  observedAt?: number | null
  hostId?: string | null
  sessionId?: string | null
}

export interface AppLogBufferOptions {
  maxEntries?: number
  maxBytes?: number
  maxEntryBytes?: number
}

export interface AppLogBuffer {
  add: (input: AppLogInput) => LogEntry | null
  snapshot: () => readonly LogEntry[]
  subscribe: (listener: () => void) => () => void
  setEnabled: (enabled: boolean) => void
  isEnabled: () => boolean
  clear: () => void
}

export function utf8Bytes(text: string): number {
  return encoder.encode(text).byteLength
}

/**
 * Cut on code-point boundaries so a CJK or emoji character is never split into
 * invalid UTF-8. The ellipsis is the visible truncation marker.
 */
export function truncateUtf8(text: string, maxBytes: number): string {
  if (utf8Bytes(text) <= maxBytes) return text
  if (maxBytes <= MARKER_BYTES) return TRUNCATION_MARKER

  const budget = maxBytes - MARKER_BYTES
  let used = 0
  let kept = ''
  for (const character of text) {
    const size = utf8Bytes(character)
    if (used + size > budget) break
    kept += character
    used += size
  }
  return kept + TRUNCATION_MARKER
}

function positiveInteger(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError('log buffer limits must be positive integers')
  }
  return value
}

/**
 * In-memory, session-scoped App Log buffer.
 *
 * Newest first. Both the row count and the total summary bytes are bounded;
 * when either limit is crossed the oldest rows are evicted first. The snapshot
 * reference is stable until the contents change, which is what makes
 * `useSyncExternalStore` safe here.
 */
export function createAppLogBuffer(
  options: AppLogBufferOptions = {},
): AppLogBuffer {
  const maxEntries = positiveInteger(options.maxEntries, 1_000)
  const maxBytes = positiveInteger(options.maxBytes, 1024 * 1024)
  const maxEntryBytes = positiveInteger(options.maxEntryBytes, 16 * 1024)
  if (maxEntryBytes < MARKER_BYTES) {
    throw new RangeError('maxEntryBytes must be at least one truncation marker')
  }
  const listeners = new Set<() => void>()
  const instance = crypto.randomUUID().slice(0, 8)

  let entries: readonly LogEntry[] = []
  let entryBytes: number[] = []
  let totalBytes = 0
  let sequence = 0
  let enabled = true
  let snapshotCache: readonly LogEntry[] | null = []

  const notify = () => {
    snapshotCache = null
    for (const listener of listeners) listener()
  }

  return {
    add(input) {
      if (!enabled) return null
      const summary = truncateUtf8(input.summary, maxEntryBytes)
      if (summary === '') return null
      sequence += 1
      const entry: LogEntry = {
        source: 'app',
        id: `app-${instance}-${sequence}`,
        observedAt: input.observedAt ?? Date.now(),
        hostId: input.hostId ?? null,
        sessionId: input.sessionId ?? null,
        level: input.level,
        summary,
      }
      const size = utf8Bytes(summary)

      entries = [entry, ...entries]
      entryBytes = [size, ...entryBytes]
      totalBytes += size

      while (entries.length > maxEntries || totalBytes > maxBytes) {
        if (entries.length === 0) break
        entries = entries.slice(0, entries.length - 1)
        totalBytes -= entryBytes[entryBytes.length - 1] ?? 0
        entryBytes = entryBytes.slice(0, entryBytes.length - 1)
      }

      notify()
      return entry
    },

    snapshot() {
      if (snapshotCache === null) {
        snapshotCache = Object.freeze([...entries])
      }
      return snapshotCache
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    setEnabled(next) {
      enabled = next
    },

    isEnabled() {
      return enabled
    },

    clear() {
      entries = []
      entryBytes = []
      totalBytes = 0
      notify()
    },
  }
}
