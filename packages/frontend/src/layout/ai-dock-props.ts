import type { ModelProfilePublic } from '@/features/ai/model-profile'
import type { AiRunner } from '@/features/ai/ai-runner'

export interface AiDockProps {
  runner: AiRunner
  profiles: ModelProfilePublic[]
  /** The text the user has selected, or null. Never read implicitly. */
  selectedText: string | null
  /** The session the selection came from, for the binding check. */
  sessionId: string | null
  /** The backend session behind the selection; see `buildContext`. */
  backendSessionId?: string | null
  hostId: string | null
  /** Backend SSH session behind the active tab, used by read-only local tools. */
  sshSessionId?: string | null
  /** Human-readable tab/host label for the local result. */
  hostLabel?: string | null
  /** Reads the active target rather than the tab snapshot it mounted under. */
  readActiveSshTarget?: () => { hostId: string; sessionId: string } | null
  onClose: () => void
  /** Called when the user asks to save a draft as a snippet. */
  onSaveSnippet?: (text: string) => void
  /** `false` when this build was compiled without the AI transport. */
  available?: boolean | null
}
