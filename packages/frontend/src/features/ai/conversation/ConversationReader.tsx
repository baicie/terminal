import type { ResourceLabels } from '@/features/genui/server-resource'
import { ConversationMessage } from './ConversationMessage'
import type { ChatTranslate } from './locale'
import type { ConversationTurn } from './types'

interface LiveProps {
  hostId: string | null
  sessionId: string | null
  hostLabel: string | null
  readActive?: () => { hostId: string; sessionId: string } | null
}

interface ConversationReaderProps {
  t: ChatTranslate
  view: 'chat' | 'reports'
  turns: readonly ConversationTurn[]
  reports: readonly ConversationTurn[]
  owner: string
  busy: boolean
  labels: ResourceLabels
  liveProps: LiveProps
  onInspect(): void
  onCopy(text: string): void
  onQuote(id: number): void
  onRetry(turn: ConversationTurn): void
}

export function ConversationReader({
  t,
  view,
  turns,
  reports,
  owner,
  busy,
  labels,
  liveProps,
  onInspect,
  onCopy,
  onQuote,
  onRetry,
}: ConversationReaderProps) {
  return (
    <>
      {view === 'chat' && turns.length === 0 && (
        <div className="space-y-2 py-5">
          <p className="text-sm">{t('empty')}</p>
          <button
            type="button"
            className="rounded border px-2 py-1 text-xs"
            onClick={onInspect}
          >
            {t('inspect')}
          </button>
        </div>
      )}
      {view === 'reports' && reports.length === 0 && (
        <p className="py-4 text-xs text-muted-foreground">{t('noReports')}</p>
      )}
      {(view === 'chat' ? turns : [...reports].reverse()).map(turn => (
        <ConversationMessage
          key={`${view}-${turn.id}`}
          turn={turn}
          owner={owner}
          t={t}
          busy={busy}
          reports={view === 'reports'}
          labels={labels}
          liveProps={liveProps}
          onCopy={onCopy}
          onQuote={() => onQuote(turn.id)}
          onRetry={() => onRetry(turn)}
        />
      ))}
    </>
  )
}
