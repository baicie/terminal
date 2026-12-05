/**
 * Structured logger events.
 *
 * Free-form `Logger.log()` text is not a safe log-source input: it can contain
 * paths, commands or secrets. Display transports therefore receive a code with
 * no payload and decide from an allowlist whether it is showable.
 */
export interface LogEvent {
  code: string
  at: number
}

export interface LogEventTransport {
  logEvent: (event: LogEvent) => void
}
