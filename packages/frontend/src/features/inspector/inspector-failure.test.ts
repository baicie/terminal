import { describe, expect, it } from 'vitest'
import {
  classifyFailure,
  classifyTransportError,
  isCancelledError,
} from './inspector-failure'

describe('inspector transport failures', () => {
  it('uses the structured SessionError kind, not only the message text', () => {
    expect(classifyTransportError({ kind: 'exec_cancelled' })).toMatchObject({
      reason: 'cancelled',
      message: 'The probe was cancelled.',
    })
    expect(classifyTransportError({ kind: 'exec_timeout' })).toMatchObject({
      reason: 'timeout',
      message: 'The probe timed out before the host answered.',
    })
    expect(
      classifyTransportError({ kind: 'session_not_found' }),
    ).toMatchObject({
      reason: 'disconnected',
      message: 'The SSH session is no longer available.',
    })
    expect(
      classifyTransportError({
        kind: 'channel_error',
        message: 'session is closed',
      }).reason,
    ).toBe('disconnected')
  })

  it('recognises cancellation and session loss from probe stderr', () => {
    expect(isCancelledError({ kind: 'exec_cancelled' })).toBe(true)
    expect(classifyFailure('session not found', 1).reason).toBe('disconnected')
    expect(classifyFailure('operation timed out', null).reason).toBe('timeout')
  })
})
