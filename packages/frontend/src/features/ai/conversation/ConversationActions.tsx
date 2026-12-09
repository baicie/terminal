import { Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { ResourceLabels } from '@/features/genui/server-resource'
import { exportReport } from './model'
import type { ChatTranslate } from './locale'
import type { ConversationTurn } from './types'

export function ConversationActions({
  turn,
  owner,
  t,
  busy,
  labels,
  hasReport,
  onCopy,
  onQuote,
  onRetry,
}: {
  turn: ConversationTurn
  owner: string
  t: ChatTranslate
  busy: boolean
  labels: ResourceLabels
  hasReport: boolean
  onCopy(text: string): void
  onQuote(): void
  onRetry(): void
}) {
  return (
    <div className="flex flex-wrap gap-1">
      {turn.answer && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="sm"
              variant="ghost"
              className="h-6 gap-1 px-1 text-[11px]"
              data-conversation-action="copy"
            >
              <Copy className="size-3" />
              {t('copy')}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {hasReport && (
              <DropdownMenuItem
                onSelect={() =>
                  onCopy(exportReport(turn, labels, t('host'), t('free'), true))
                }
              >
                {t('markdown')}
              </DropdownMenuItem>
            )}
            {hasReport && (
              <DropdownMenuItem
                onSelect={() =>
                  onCopy(exportReport(turn, labels, t('host'), t('free'), false))
                }
              >
                {t('plain')}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => onCopy(turn.answer)}>
              {t('copyAnswer')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {hasReport && owner === turn.owner && (
        <Button
          size="sm"
          variant="ghost"
          className="h-6 px-1 text-[11px]"
          data-conversation-action="quote"
          disabled={busy}
          onClick={onQuote}
        >
          {t('follow')} ↗
        </Button>
      )}
      {(turn.status === 'failed' || turn.status === 'stopped') &&
        owner === turn.owner && (
          <Button
            size="sm"
            variant="outline"
            className="h-6 px-1.5 text-[11px]"
            data-conversation-action="retry"
            disabled={busy}
            onClick={onRetry}
          >
            {t('retry')}
          </Button>
        )}
    </div>
  )
}
