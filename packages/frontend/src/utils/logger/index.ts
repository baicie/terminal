import { appLogBuffer } from '@/features/app-logs/app-log-store'
import { AppLogDisplayTransport } from '@/features/app-logs/app-log-transport'
import { ConsoleLogTransport } from './console-transport'
import { LogLevel } from './log-level'
import { Logger } from './logger'

const _logger = new Logger([new ConsoleLogTransport(LogLevel.Debug)])
_logger.addEventTransport(new AppLogDisplayTransport(appLogBuffer))

export function getLogger(): Logger {
  return _logger
}

export function useLogger(): Logger {
  return _logger
}
