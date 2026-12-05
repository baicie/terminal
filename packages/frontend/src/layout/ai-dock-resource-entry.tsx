import { ServerResourcePanel } from '@/features/genui/ServerResourcePanel'

interface AiDockResourceEntryProps {
  hostId: string | null
  sshSessionId: string | null
  hostLabel: string | null
  readActive?: () => { hostId: string; sessionId: string } | null
}

/** The AI dock's local, model-free Inspector result. */
export function AiDockResourceEntry({
  hostId,
  sshSessionId,
  hostLabel,
  readActive,
}: AiDockResourceEntryProps) {
  return (
    <ServerResourcePanel
      hostId={hostId}
      sessionId={sshSessionId}
      hostLabel={hostLabel}
      readActive={readActive}
    />
  )
}
