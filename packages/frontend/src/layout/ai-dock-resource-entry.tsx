import { lazy, Suspense } from 'react'

const ServerResourcePanel = lazy(() =>
  import('@/features/genui/ServerResourcePanel').then(module => ({
    default: module.ServerResourcePanel,
  })),
)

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
    <Suspense
      fallback={
        <div
          className="h-16 rounded-md border border-dashed"
          aria-hidden="true"
          data-testid="genui-resource-loading"
        />
      }
    >
      <ServerResourcePanel
        hostId={hostId}
        sessionId={sshSessionId}
        hostLabel={hostLabel}
        readActive={readActive}
      />
    </Suspense>
  )
}
