import { lazy, Suspense } from 'react'

const LiveResourcePanel = lazy(() =>
  import('@/features/genui/LiveResourcePanel').then(module => ({
    default: module.LiveResourcePanel,
  })),
)

export interface AiDockLiveResourceProps {
  hostId: string | null
  sessionId: string | null
  hostLabel: string | null
  readActive?: () => { hostId: string; sessionId: string } | null
}

/** Model-selected results stay in a lazy GenUI chunk, like the manual card. */
export function AiDockLiveResource(props: AiDockLiveResourceProps) {
  return (
    <Suspense fallback={null}>
      <LiveResourcePanel {...props} />
    </Suspense>
  )
}
