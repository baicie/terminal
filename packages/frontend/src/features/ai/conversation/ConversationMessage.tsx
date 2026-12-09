import { useMemo } from 'react'
import type { ResourceLabels, ResourceTarget } from '@/features/genui/server-resource'
import { LiveResourcePanel } from '@/features/genui/LiveResourcePanel'
import { ConversationActions } from './ConversationActions'
import { ConversationTool } from './ConversationTool'
import { ResourceReportCard } from './ResourceReportCard'
import type { ChatTranslate } from './locale'
import type { ConversationTurn, ResourceReading } from './types'

interface LiveProps {
  hostId: string | null
  sessionId: string | null
  hostLabel: string | null
  readActive?: () => { hostId: string; sessionId: string } | null
}

interface ConversationMessageProps {
  turn: ConversationTurn
  owner: string
  t: ChatTranslate
  busy: boolean
  reports: boolean
  labels: ResourceLabels
  liveProps: LiveProps
  onQuote(): void
  onRetry(): void
  onCopy(text: string): void
}

export function ConversationMessage({
  turn,
  owner,
  t,
  busy,
  reports,
  labels,
  liveProps,
  onQuote,
  onRetry,
  onCopy,
}: ConversationMessageProps) {
  const sample = turn.sample
  const hasReport = turn.status === 'done' && sample !== undefined
  const activeProbe =
    !reports &&
    turn.action === 'inspect-server-resource' &&
    (turn.status === 'requested' ||
      turn.status === 'reading' ||
      turn.status === 'writing') &&
    sample === undefined
  const reportTarget = useMemo(
    () => (sample ? targetOf(sample) : null),
    [sample],
  )
  const showSample =
    sample !== undefined &&
    reportTarget !== null &&
    (hasReport || turn.status === 'writing')

  return (
    <article
      data-conversation-turn={turn.id}
      data-phase={turn.status}
      className="min-w-0 space-y-2 border-b py-3 last:border-0"
    >
      <p className="ml-auto w-fit max-w-[94%] whitespace-pre-wrap break-words rounded-lg bg-muted px-2.5 py-1.5 text-xs leading-relaxed">
        {turn.question}
      </p>
      {turn.references.length > 0 && (
        <p className="text-right text-[10px] text-muted-foreground">
          {t('references')} {turn.references.join(' / ')}
        </p>
      )}
      <div className="flex items-center justify-between gap-1 text-[11px]">
        <strong className="font-medium">{t('title')}</strong>
        <span
          className="text-muted-foreground"
          role="status"
          data-conversation-phase
        >
          {owner !== turn.owner ? t('old') : t(phaseKey(turn.status))}
        </span>
      </div>
      {turn.tool && !reports && <ConversationTool turn={turn} t={t} />}
      {activeProbe && (
        <LiveResourcePanel
          hostId={liveProps.hostId}
          sessionId={liveProps.sessionId}
          hostLabel={liveProps.hostLabel}
          readActive={liveProps.readActive}
        />
      )}
      {turn.answer && (
        <p
          className="whitespace-pre-wrap break-words text-xs leading-relaxed"
          data-testid="ai-answer"
        >
          {turn.answer}
        </p>
      )}
      {turn.status === 'done' && turn.answer.length === 0 && !sample && (
        <p className="text-xs text-muted-foreground">{t('noAnswer')}</p>
      )}
      {showSample && reportTarget && sample && (
        <ResourceReportCard
          target={reportTarget}
          reading={sample}
          labels={labels}
          turnId={turn.id}
          title={t('report')}
        />
      )}
      {(turn.status === 'failed' || turn.status === 'stopped') && (
        <p className="text-xs text-destructive">
          {turn.failure?.message ?? t(turn.status)}
        </p>
      )}
      <ConversationActions
        turn={turn}
        owner={owner}
        t={t}
        busy={busy}
        labels={labels}
        hasReport={hasReport}
        onCopy={onCopy}
        onQuote={onQuote}
        onRetry={onRetry}
      />
    </article>
  )
}

function targetOf(reading: ResourceReading): ResourceTarget {
  return {
    hostId: reading.owner.hostId,
    sessionId: reading.owner.backendSessionId,
    hostLabel: reading.hostLabel,
  }
}

function phaseKey(status: ConversationTurn['status']) {
  if (status === 'reading') return 'sampling' as const
  return status
}
