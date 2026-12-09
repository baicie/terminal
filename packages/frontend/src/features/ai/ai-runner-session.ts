import { isRunning, type AiRun } from './ai-run-state'

export interface SessionChangeEvent {
  type: 'session-changed'
  visibleSessionId: string | null
  visibleBackendSessionId: string | null
}

/**
 * Compare both identities: a reconnect keeps the tab and replaces the backend
 * session, so a tab-only comparison would leave the old answer current.
 */
export function planSessionChange(
  state: AiRun,
  visibleSessionId: string | null,
  visibleBackendSessionId: string | null,
): { event: SessionChangeEvent; cancel: boolean } {
  const changed =
    state.sessionId !== visibleSessionId ||
    state.backendSessionId !== visibleBackendSessionId
  return {
    event: {
      type: 'session-changed',
      visibleSessionId,
      visibleBackendSessionId,
    },
    cancel: state.status !== 'idle' && changed && isRunning(state),
  }
}
