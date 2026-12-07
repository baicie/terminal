import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  MAX_CONTEXT_BYTES,
  utf8Bytes,
  type ContextProblem,
} from '@/features/ai/context-review'

interface AiDockPromptEditorProps {
  draft: string
  problem: ContextProblem | null
  disabled: boolean
  sending: boolean
  digesting: boolean
  onDraftChange(value: string): void
  onSend(): void
}

/** Free-form prompt for the model-selected read-only resource tool. */
export function AiDockPromptEditor({
  draft,
  problem,
  disabled,
  sending,
  digesting,
  onDraftChange,
  onSend,
}: AiDockPromptEditorProps) {
  const { t } = useTranslation()
  const bytes = utf8Bytes(draft)
  return (
    <div className="space-y-2" data-testid="ai-resource-prompt-editor">
      <div className="space-y-1">
        <Label htmlFor="ai-resource-prompt" className="text-xs">
          {t('ai.resourcePrompt')}
        </Label>
        <p className="text-xs text-muted-foreground">
          {t('ai.resourcePromptHint')}
        </p>
        <Textarea
          id="ai-resource-prompt"
          value={draft}
          onChange={event => onDraftChange(event.target.value)}
          aria-invalid={problem !== null}
          className="max-h-60 min-h-24 overflow-auto text-xs"
          data-testid="ai-resource-prompt"
        />
        <p className="text-xs text-muted-foreground">
          {t('ai.bytesOfLimit', {
            bytes,
            limit: MAX_CONTEXT_BYTES,
          })}
        </p>
      </div>
      {problem && (
        <p className="text-sm text-destructive" role="alert">
          {problem.reason === 'empty'
            ? t('ai.emptyContext')
            : problem.reason === 'too-large'
              ? t('ai.tooLargeContext', {
                  bytes: problem.bytes,
                  limit: problem.limit,
                })
              : t('ai.invalidContext', {
                  detail: problem.reason === 'digest-failed' ? problem.detail : '',
                })}
        </p>
      )}
      <Button
        size="sm"
        onClick={onSend}
        disabled={disabled || sending || digesting || problem !== null}
        data-testid="ai-send"
      >
        {sending
          ? t('ai.sending')
          : digesting
            ? t('ai.preparing')
            : t('ai.approveAndSend')}
      </Button>
    </div>
  )
}
