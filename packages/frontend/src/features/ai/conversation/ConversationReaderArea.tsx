import type { RefObject } from 'react'
import type { ResourceLabels } from '@/features/genui/server-resource'
import { ConversationReader } from './ConversationReader'
import { ConversationLiveSurface } from './ConversationLiveSurface'
import type { ChatTranslate } from './locale'
import type { ConversationTurn } from './types'

interface ConversationReaderAreaProps {
  t: ChatTranslate
  view: 'chat' | 'reports'
  turns: readonly ConversationTurn[]
  reports: readonly ConversationTurn[]
  activeTurn: ConversationTurn | null
  owner: string
  busy: boolean
  labels: ResourceLabels
  liveProps: {
    hostId: string | null
    sessionId: string | null
    hostLabel: string | null
    readActive?: () => { hostId: string; sessionId: string } | null
  }
  scrollRef: RefObject<HTMLDivElement | null>
  following: RefObject<boolean>
  onInspect(): void
  onCopy(text: string): void
  onQuote(id: number): void
  onRetry(turn: ConversationTurn): void
}

export function ConversationReaderArea({
  t,
  view,
  turns,
  reports,
  activeTurn,
  owner,
  busy,
  labels,
  liveProps,
  scrollRef,
  following,
  onInspect,
  onCopy,
  onQuote,
  onRetry,
}: ConversationReaderAreaProps) {
  return (
    <div
      ref={scrollRef}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5"
      tabIndex={0}
      data-conversation-reader
      onScroll={event => {
        const element = event.currentTarget
        following.current =
          element.scrollHeight - element.scrollTop - element.clientHeight < 32
      }}
    >
      <ConversationLiveSurface
        view={view}
        turn={activeTurn}
        hostId={liveProps.hostId}
        sessionId={liveProps.sessionId}
        hostLabel={liveProps.hostLabel}
        readActive={liveProps.readActive}
      />
      <ConversationReader
        t={t}
        view={view}
        turns={turns}
        reports={reports}
        owner={owner}
        busy={busy}
        labels={labels}
        onInspect={onInspect}
        onCopy={onCopy}
        onQuote={onQuote}
        onRetry={onRetry}
      />
    </div>
  )
}
