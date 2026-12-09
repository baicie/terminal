import { LiveResourcePanel } from '@/features/genui/LiveResourcePanel'
import type { ConversationTurn } from './types'

interface ConversationLiveSurfaceProps {
  view: 'chat' | 'reports'
  turn: ConversationTurn | null
  hostId: string | null
  sessionId: string | null
  hostLabel: string | null
  readActive?: () => { hostId: string; sessionId: string } | null
}

/**
 * The active inspection's surface lives outside the message list so switching
 * between Chat and Reports never unmounts it while the SSH probe is running.
 */
export function ConversationLiveSurface({
  view,
  turn,
  hostId,
  sessionId,
  hostLabel,
  readActive,
}: ConversationLiveSurfaceProps) {
  if (!turn || turn.action !== 'inspect-server-resource') return null
  if (
    turn.status !== 'requested' &&
    turn.status !== 'reading' &&
    turn.status !== 'writing'
  ) {
    return null
  }
  return (
    <div
      className={view === 'reports' || turn.sample ? 'hidden' : 'pt-2'}
      data-active-live-surface
    >
      <LiveResourcePanel
        hostId={hostId}
        sessionId={sessionId}
        hostLabel={hostLabel}
        readActive={readActive}
      />
    </div>
  )
}
