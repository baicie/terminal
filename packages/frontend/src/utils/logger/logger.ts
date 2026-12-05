import type { LogTransport } from './transport'
import type { LogEvent, LogEventTransport } from './event'
import { LogLevel } from './log-level'

/**
 * Log Service
 */
export class Logger {
  constructor(
    private transports: LogTransport[],
    private eventTransports: LogEventTransport[] = [],
  ) {
    this.transports = transports
  }

  public addTransport(transport: LogTransport): void {
    this.transports.push(transport)
  }

  public addEventTransport(transport: LogEventTransport): void {
    this.eventTransports.push(transport)
  }

  public error(msg: string): void {
    this.log(LogLevel.Error, msg)
  }

  public warn(msg: string): void {
    this.log(LogLevel.Warn, msg)
  }

  public info(msg: string): void {
    this.log(LogLevel.Info, msg)
  }

  public debug(msg: string): void {
    this.log(LogLevel.Debug, msg)
  }

  public log(level: LogLevel, msg: string): void {
    this.transports.forEach(transport => {
      transport.log(level, 'app', msg)
    })
  }

  /**
   * Emit a structured, allowlistable event. Deliberately has no free-text
   * payload: the display transport maps `code` to safe copy.
   */
  public event(code: string, at = Date.now()): void {
    const event: LogEvent = { code, at }
    this.eventTransports.forEach(transport => {
      transport.logEvent(event)
    })
  }
}
