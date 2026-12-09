import type { ChatTranslate } from './locale'
import { ConversationComposer } from './ConversationComposer'

interface ConversationFooterProps {
  t: ChatTranslate
  draft: string
  busy: boolean
  selectedText: string | null
  availableSelection: string | null
  references: readonly string[]
  historyIncluded: boolean
  canIncludeHistory: boolean
  preview: string
  disabled: boolean
  onDraft(value: string): void
  onSend(): void
  onStop(): void
  onInspect(): void
  onRemoveSelection(): void
  onAttachSelection(): void
  onIncludeHistory(): void
  onRemoveReferences(): void
  onRemoveHistory(): void
}

export function ConversationFooter({
  t,
  draft,
  busy,
  selectedText,
  availableSelection,
  references,
  historyIncluded,
  canIncludeHistory,
  preview,
  disabled,
  onDraft,
  onSend,
  onStop,
  onInspect,
  onRemoveSelection,
  onAttachSelection,
  onIncludeHistory,
  onRemoveReferences,
  onRemoveHistory,
}: ConversationFooterProps) {
  return (
    <ConversationComposer
      t={t}
      draft={draft}
      busy={busy}
      selectedText={selectedText}
      availableSelection={availableSelection}
      references={references}
      historyIncluded={historyIncluded}
      canIncludeHistory={canIncludeHistory}
      preview={preview}
      disabled={disabled}
      onDraft={onDraft}
      onSend={onSend}
      onStop={onStop}
      onInspect={onInspect}
      onRemoveSelection={onRemoveSelection}
      onAttachSelection={onAttachSelection}
      onIncludeHistory={onIncludeHistory}
      onRemoveReferences={onRemoveReferences}
      onRemoveHistory={onRemoveHistory}
    />
  )
}
