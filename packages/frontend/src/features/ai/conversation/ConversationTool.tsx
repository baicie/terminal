import { ChevronRight, Wrench } from 'lucide-react'
import type { ChatTranslate } from './locale'
import type { ConversationTurn } from './types'

export function ConversationTool({
  turn,
  t,
}: {
  turn: ConversationTurn
  t: ChatTranslate
}) {
  const tool = turn.tool
  if (!tool) return null
  return (
    <details className="group text-[10px] text-muted-foreground">
      <summary className="flex min-w-0 cursor-pointer list-none items-center gap-1 text-[11px]">
        <ChevronRight className="size-3 group-open:rotate-90" />
        <Wrench className="size-3" />
        <span className="min-w-0 break-all">
          {t('tool')} · {tool.name}
        </span>
      </summary>
      <div className="ml-1 mt-1 space-y-1 border-l pl-2">
        <code className="block break-all text-foreground">
          inspect_server_resource({})
        </code>
        <p>
          {tool.hostLabel ?? 'host'} · {t('sampling')} ·{' '}
          {statusText(t, tool.status)}
        </p>
        <p>
          {t('time')} {new Date(tool.startedAt).toLocaleTimeString()}
          {tool.finishedAt
            ? ` · ${Math.max(0, tool.finishedAt - tool.startedAt)} ms`
            : ''}
        </p>
        {tool.summary && <p>{tool.summary}</p>}
      </div>
    </details>
  )
}

function statusText(
  t: ChatTranslate,
  status: NonNullable<ConversationTurn['tool']>['status'],
) {
  if (status === 'requested') return t('requested')
  if (status === 'running') return t('sampling')
  if (status === 'succeeded') return t('sampled')
  return t('failed')
}
