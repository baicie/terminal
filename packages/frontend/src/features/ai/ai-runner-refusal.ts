import type { AiFailure } from './ai-run-state'

/** The outcome of asking to start a run. */
export type StartRefusal =
  | 'no-profile'
  | 'profile-unusable'
  | 'context-not-approved'
  | 'context-changed'
  | 'action-changed'
  | 'destination-changed'
  | 'session-changed'
  | 'run-in-progress'
  | 'cancelled'

export const REFUSAL_MESSAGES: Record<StartRefusal, string> = {
  'no-profile': 'Choose a model profile first.',
  'profile-unusable': 'That model profile cannot be used right now.',
  'context-not-approved': 'Review and approve the text before sending it.',
  'context-changed': 'The text changed after you approved it. Review it again.',
  'action-changed':
    'The action changed after you approved the text. Review it again.',
  'destination-changed':
    'The model profile changed after you approved it. Review the destination and send again.',
  'session-changed': 'You switched sessions. Re-select the text in this one.',
  'run-in-progress': 'A request is already running. Cancel it or wait.',
  cancelled: 'Cancelled.',
}

/** A failure the UI can render without inventing one. */
export function failureForRefusal(refusal: StartRefusal): AiFailure {
  return { kind: 'no-profile', message: REFUSAL_MESSAGES[refusal] }
}
