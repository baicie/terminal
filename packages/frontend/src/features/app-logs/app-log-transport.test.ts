import { describe, expect, it } from 'vitest'
import { Logger } from '@/utils/logger/logger'
import { createAppLogBuffer } from './bounded-log-buffer'
import { AppLogDisplayTransport } from './app-log-transport'

function loggerFor(buffer: ReturnType<typeof createAppLogBuffer>) {
  return new Logger([], [new AppLogDisplayTransport(buffer)])
}

describe('L2 — controlled App Log transport', () => {
  it('maps allowlisted event codes to bounded display rows', () => {
    const buffer = createAppLogBuffer()
    const logger = loggerFor(buffer)

    logger.event('transfer.blocked', 123)

    const [row] = buffer.snapshot()
    expect(row.summary).toBe('A transfer was blocked before it started')
    expect(row.level).toBe('warn')
    expect(row.observedAt).toBe(123)
    expect(row.source).toBe('app')
  })

  it('ignores unknown codes and free-form log text', () => {
    const buffer = createAppLogBuffer()
    const logger = loggerFor(buffer)

    logger.event('unknown.event')
    logger.error('SECRET SENTINEL must not become an App Log row')

    expect(buffer.snapshot()).toHaveLength(0)
  })

  it('does not record events while the display source is disabled', () => {
    const buffer = createAppLogBuffer()
    const logger = loggerFor(buffer)
    buffer.setEnabled(false)

    logger.event('transfer.listener.unavailable')

    expect(buffer.snapshot()).toHaveLength(0)
  })
})
