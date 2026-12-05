import { ServerResourcePanel } from '@/features/genui/ServerResourcePanel'

export interface AiDockResourceProps {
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
}: AiDockResourceProps) {
  return (
    <ServerResourcePanel
      hostId={hostId}
      sessionId={sshSessionId}
      hostLabel={hostLabel}
      readActive={readActive}
    />
  )
}
