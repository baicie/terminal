import { invoke } from '@tauri-apps/api/core'

export interface LogExportSession {
  id: string
  path: string
}

/**
 * The native side owns the save dialog and every filesystem operation.
 *
 * The WebView receives only an opaque session id and can write chunks,
 * commit or cancel that session. It cannot name a path, which is why this
 * does not need a broad fs scope.
 */
export interface LogExportFileService {
  begin(defaultName: string): Promise<LogExportSession | null>
  write(sessionId: string, chunk: string): Promise<number>
  finish(sessionId: string): Promise<string>
  cancel(sessionId: string): Promise<void>
}

export interface LogExportWriteResult {
  status: 'saved' | 'cancelled'
  path?: string
  count: number
}

interface WriteLogExportOptions {
  lines: readonly string[]
  fileService: LogExportFileService
  signal?: AbortSignal
  chunkSize?: number
  onProgress?: (written: number, total: number) => void
  /** Test seam: let a queued Cancel event run between chunks. */
  yieldBetweenChunks?: () => Promise<void>
}

interface NativeSessionInfo {
  sessionId: string
  path: string
}

export const tauriLogExportFileService: LogExportFileService = {
  async begin(defaultName) {
    const info = await invoke<NativeSessionInfo | null>('log_export_begin', {
      defaultName,
    })
    return info ? { id: info.sessionId, path: info.path } : null
  },
  write(sessionId, chunk) {
    return invoke<number>('log_export_write', { sessionId, chunk })
  },
  finish(sessionId) {
    return invoke<string>('log_export_finish', { sessionId })
  },
  cancel(sessionId) {
    return invoke<void>('log_export_cancel', { sessionId })
  },
}

export function defaultLogExportName(now = new Date()): string {
  return `terminal-logs-${now.toISOString().slice(0, 10)}.jsonl`
}

function abortError(): DOMException {
  return new DOMException('Log export cancelled', 'AbortError')
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError()
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException
    ? error.name === 'AbortError'
    : typeof error === 'object' &&
        error !== null &&
        'name' in error &&
        (error as { name?: unknown }).name === 'AbortError'
}

/**
 * Write JSON Lines through a native, non-path-addressable export session.
 *
 * The Rust side creates a temp file in the target directory, then flushes,
 * syncs and atomically replaces the target on finish. A cancel or write
 * failure calls the cancel command, which removes only that session's temp
 * file; the target is not touched.
 */
export async function writeLogExport({
  lines,
  fileService,
  signal,
  chunkSize = 50,
  onProgress,
  yieldBetweenChunks = () => new Promise(resolve => setTimeout(resolve, 0)),
}: WriteLogExportOptions): Promise<LogExportWriteResult> {
  if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0) {
    throw new RangeError('log export chunkSize must be a positive integer')
  }
  if (signal?.aborted) return { status: 'cancelled', count: 0 }

  const session = await fileService.begin(defaultLogExportName())
  if (!session) return { status: 'cancelled', count: 0 }
  if (signal?.aborted) {
    await fileService.cancel(session.id).catch(() => undefined)
    return { status: 'cancelled', count: 0 }
  }

  const encoder = new TextEncoder()
  let written = 0
  let finished = false

  try {
    for (let index = 0; index < lines.length; index += chunkSize) {
      throwIfAborted(signal)
      const chunk = lines
        .slice(index, index + chunkSize)
        .map(line => `${line}\n`)
        .join('')
      const chunkBytes = encoder.encode(chunk).byteLength
      const accepted = await fileService.write(session.id, chunk)
      if (accepted !== chunkBytes) {
        throw new Error(`log export wrote ${accepted} of ${chunkBytes} bytes`)
      }
      written += chunkSize
      onProgress?.(Math.min(written, lines.length), lines.length)
      await yieldBetweenChunks()
      throwIfAborted(signal)
    }

    throwIfAborted(signal)
    const path = await fileService.finish(session.id)
    finished = true
    return { status: 'saved', path, count: lines.length }
  } catch (error) {
    if (!finished) {
      try {
        await fileService.cancel(session.id)
      } catch {
        // Cleanup of this attempt must not mask the original failure.
      }
    }
    if (isAbortError(error)) return { status: 'cancelled', count: 0 }
    throw error
  }
}
