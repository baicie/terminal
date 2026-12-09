import { lazy, Suspense } from 'react'
import { AiDock } from './ai-dock-view'
import type { AiDockProps } from './ai-dock-props'

const ConversationPanel = lazy(() =>
  import('@/features/ai/conversation/ConversationPanel').then(module => ({
    default: module.ConversationPanel,
  })),
)

/** The conversation shell owns the AI slot; the original tools stay reachable. */
export function AiDockEntry(props: AiDockProps) {
  const original = <AiDock {...props} />
  return (
    <Suspense fallback={original}>
      <ConversationPanel {...props} original={original} />
    </Suspense>
  )
}
