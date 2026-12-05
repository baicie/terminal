import { createAppLogBuffer } from './bounded-log-buffer'
import {
  LOG_BUFFER_MAX_BYTES,
  LOG_BUFFER_MAX_ENTRIES,
  LOG_BUFFER_MAX_ENTRY_BYTES,
} from './log-limits'

export const APP_LOG_MAX_ENTRIES = LOG_BUFFER_MAX_ENTRIES
export const APP_LOG_MAX_BYTES = LOG_BUFFER_MAX_BYTES
export const APP_LOG_MAX_ENTRY_BYTES = LOG_BUFFER_MAX_ENTRY_BYTES

export const appLogBuffer = createAppLogBuffer({
  maxEntries: APP_LOG_MAX_ENTRIES,
  maxBytes: APP_LOG_MAX_BYTES,
  maxEntryBytes: APP_LOG_MAX_ENTRY_BYTES,
})
