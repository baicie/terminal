import type { AiAction } from './ai-runtime-deps'
import type { ApprovedContext } from './context-review'
import type { ModelProfilePublic } from './model-profile'

/** What a caller asks the runner to start, after the approval was sealed. */
export interface StartInput {
  action: AiAction
  profile: ModelProfilePublic
  context: ApprovedContext
  /** Aborts the window between confirmation and dispatch. */
  signal?: AbortSignal
}
