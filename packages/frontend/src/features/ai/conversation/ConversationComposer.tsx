import { useRef } from 'react'
import { ArrowUp, RefreshCw, Square, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { ChatTranslate } from './locale'

interface ConversationComposerProps {
  t: ChatTranslate
  draft: string
  busy: boolean
  selectedText: string | null
  references: readonly string[]
  disabled: boolean
  onDraft(value: string): void
  onSend(): void
  onStop(): void
  onInspect(): void
  onRemoveSelection(): void
  onRemoveReferences(): void
}

export function ConversationComposer({
  t,
  draft,
  busy,
  selectedText,
  references,
  disabled,
  onDraft,
  onSend,
  onStop,
  onInspect,
  onRemoveSelection,
  onRemoveReferences,
}: ConversationComposerProps) {
  const input = useRef<HTMLTextAreaElement>(null)

  return (
    <div className="shrink-0 space-y-1.5 border-t bg-background p-2">
      <div className="flex flex-wrap items-center gap-1">
        {selectedText && (
          <Button
            size="sm"
            variant="secondary"
            className="h-auto max-w-full gap-1 whitespace-normal px-1.5 py-0.5 text-[10px]"
            onClick={onRemoveSelection}
            aria-label={t('removeSelected')}
          >
            {t('selected')}
            <X className="size-3" />
          </Button>
        )}
        {references.length > 0 && (
          <Button
            size="sm"
            variant="secondary"
            className="h-auto max-w-full gap-1 whitespace-normal px-1.5 py-0.5 text-[10px]"
            onClick={onRemoveReferences}
            aria-label={t('removeReferences')}
          >
            {t('references')} {references.join(' / ')}
            <X className="size-3" />
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto h-6 gap-1 px-1 text-[11px]"
          disabled={busy || disabled}
          onClick={onInspect}
          data-conversation-action="inspect"
        >
          <RefreshCw className="size-3" />
          {t('inspect')}
        </Button>
      </div>
      <div className="flex items-end gap-1 rounded-md border bg-background p-1 focus-within:ring-1 focus-within:ring-ring">
        <Textarea
          ref={input}
          aria-label={t('ask')}
          placeholder={t('ask')}
          value={draft}
          maxLength={4000}
          disabled={disabled}
          className="max-h-24 min-h-11 flex-1 resize-none border-0 bg-transparent px-1.5 py-1 text-xs shadow-none focus-visible:ring-0 dark:bg-transparent md:text-xs"
          data-conversation-draft
          onChange={event => onDraft(event.target.value)}
          onKeyDown={event => {
            if (
              event.key !== 'Enter' ||
              event.shiftKey ||
              event.nativeEvent.isComposing ||
              event.nativeEvent.keyCode === 229
            ) {
              return
            }
            event.preventDefault()
            event.stopPropagation()
            if (!busy && draft.trim()) onSend()
          }}
        />
        <Button
          size="icon"
          className="size-7"
          aria-label={t(busy ? 'stop' : 'send')}
          title={t(busy ? 'stop' : 'send')}
          data-conversation-action="send"
          disabled={disabled || (!busy && !draft.trim())}
          onClick={busy ? onStop : onSend}
        >
          {busy ? <Square className="size-3" /> : <ArrowUp className="size-3.5" />}
        </Button>
      </div>
    </div>
  )
}
