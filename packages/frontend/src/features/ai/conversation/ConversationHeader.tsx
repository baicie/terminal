import { Ellipsis, Sparkles, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { ChatTranslate } from './locale'

interface ConversationHeaderProps {
  t: ChatTranslate
  view: 'chat' | 'reports'
  reportCount: number
  busy: boolean
  onView(view: 'chat' | 'reports'): void
  onTools(): void
  onClear(): void
  onClose(): void
}

export function ConversationHeader({
  t,
  view,
  reportCount,
  busy,
  onView,
  onTools,
  onClear,
  onClose,
}: ConversationHeaderProps) {
  return (
    <>
      <header className="flex min-w-0 items-center gap-1 border-b px-2 py-1.5 [[data-presentation=overlay]_&]:pr-8">
        <Sparkles className="ml-0.5 size-4 shrink-0 text-muted-foreground" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{t('title')}</h2>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t('more')}
              data-conversation-action="more"
            >
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              data-conversation-action="tools"
              onSelect={onTools}
            >
              {t('tools')}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={busy} onSelect={onClear}>
              {t('clear')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          size="icon"
          variant="ghost"
          className="size-7 [[data-presentation=overlay]_&]:hidden"
          aria-label={t('close')}
          data-conversation-action="close"
          onClick={onClose}
        >
          <X />
        </Button>
      </header>
      <nav
        className="flex min-w-0 items-center gap-1 border-b px-2 py-1"
        aria-label={t('title')}
      >
        {(['chat', 'reports'] as const).map(item => (
          <Button
            key={item}
            size="sm"
            variant={view === item ? 'secondary' : 'ghost'}
            className="h-6 px-2 text-[11px]"
            aria-pressed={view === item}
            onClick={() => onView(item)}
          >
            {t(item)}
            {item === 'reports' ? ` ${reportCount}` : ''}
          </Button>
        ))}
      </nav>
    </>
  )
}
