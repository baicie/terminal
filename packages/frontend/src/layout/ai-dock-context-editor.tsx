/**
 * The AI dock's approval surface.
 *
 * The user approves a draft, not the terminal selection. The original selection is
 * shown read-only next to the editable final text so the two can be compared, and
 * the byte count is computed from the final UTF-8 text rather than its length in
 * UTF-16 code units. Nothing here sends anything: the caller owns the send action.
 */

import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  MAX_CONTEXT_BYTES,
  utf8Bytes,
  type ContextProblem,
} from '@/features/ai/context-review'

interface AiDockContextEditorProps {
  originalText: string
  draft: string
  problem: ContextProblem | null
  disabled: boolean
  sending: boolean
  digesting: boolean
  onDraftChange(value: string): void
  onRestore(): void
  onSend(): void
}

function problemText(
  problem: ContextProblem,
  t: ReturnType<typeof useTranslation>['t'],
): string {
  if (problem.reason === 'empty') return t('ai.emptyContext')
  if (problem.reason === 'too-large') {
    return t('ai.tooLargeContext', {
      bytes: problem.bytes,
      limit: problem.limit,
    })
  }
  if (problem.reason === 'digest-failed') {
    return t('ai.digestFailed', { detail: problem.detail })
  }
  return t('ai.invalidContext', { detail: problem.detail })
}

export function AiDockContextEditor({
  originalText,
  draft,
  problem,
  disabled,
  sending,
  digesting,
  onDraftChange,
  onRestore,
  onSend,
}: AiDockContextEditorProps) {
  const { t } = useTranslation()
  const bytes = utf8Bytes(draft)

  return (
    <div className="space-y-2" data-testid="ai-context-preview">
      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground">
          {t('ai.originalSelection')}
        </Label>
        <pre
          className="max-h-24 overflow-auto rounded bg-muted p-2 text-xs whitespace-pre-wrap"
          data-testid="ai-original-context"
        >
          {originalText}
        </pre>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="ai-final-text" className="text-xs">
            {t('ai.finalText')}
          </Label>
          <Button
            size="sm"
            variant="ghost"
            onClick={onRestore}
            disabled={draft === originalText}
          >
            {t('ai.restoreOriginal')}
          </Button>
        </div>
        <Textarea
          id="ai-final-text"
          value={draft}
          onChange={event => onDraftChange(event.target.value)}
          aria-invalid={problem !== null}
          aria-describedby="ai-context-problem ai-context-bytes"
          className="max-h-60 min-h-24 overflow-auto font-mono text-xs"
        />
        <p
          id="ai-context-bytes"
          className="text-xs text-muted-foreground"
          data-testid="ai-context-bytes"
        >
          {t('ai.bytesOfLimit', {
            bytes,
            limit: MAX_CONTEXT_BYTES,
          })}
        </p>
        <p className="text-xs text-muted-foreground">{t('ai.redactionHint')}</p>
      </div>

      {problem && (
        <p
          id="ai-context-problem"
          className="text-sm text-destructive"
          role="alert"
          data-testid="ai-context-problem"
        >
          {problemText(problem, t)}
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
