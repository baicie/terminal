import type { LogLevelName } from './log-entry'

interface AppLogEventDefinition {
  level: Exclude<LogLevelName, null>
  summary: string
}

/**
 * The allowlist of App Log events. Only these codes can reach the display
 * buffer; unknown codes and free-form log text are ignored by design.
 */
export const APP_LOG_EVENTS = {
  'transfer.blocked': {
    level: 'warn',
    summary: 'A transfer was blocked before it started',
  },
  'transfer.listener.unavailable': {
    level: 'warn',
    summary: 'Transfer progress listener could not be installed',
  },
} as const satisfies Record<string, AppLogEventDefinition>

export type AppLogEventCode = keyof typeof APP_LOG_EVENTS

export function appLogEvent(code: string): AppLogEventDefinition | undefined {
  return (APP_LOG_EVENTS as Record<string, AppLogEventDefinition>)[code]
}
