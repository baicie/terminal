import type { LogEvent, LogEventTransport } from '@/utils/logger/event'
import { appLogEvent } from './app-log-events'
import type { AppLogBuffer } from './bounded-log-buffer'

export class AppLogDisplayTransport implements LogEventTransport {
  constructor(private readonly buffer: AppLogBuffer) {}

  logEvent(event: LogEvent): void {
    const definition = appLogEvent(event.code)
    if (!definition) return
    this.buffer.add({
      level: definition.level,
      summary: definition.summary,
      observedAt: event.at,
    })
  }
}
