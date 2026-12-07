import { useTranslation } from 'react-i18next'
import type { ContextProblem } from '@/features/ai/context-review'
import type { AiAction, AiRun } from '@/features/ai/ai-run-state'
import type { AiRunner } from '@/features/ai/ai-runner'
import { AiDockContextEditor } from './ai-dock-context-editor'
import { AiDockPromptEditor } from './ai-dock-prompt-editor'
import { AiDockResult } from './ai-dock-result'

interface AiDockReviewAreaProps {
  action: AiAction
  candidate: boolean
  approved: boolean
  selectedText: string | null
  draft: string
  contextProblem: ContextProblem | null
  profileIssue: string | null
  sending: boolean
  digesting: boolean
  refusal: string | null
  runner: AiRunner
  run: AiRun
  copied: boolean
  setCopied(value: boolean): void
  setDraft(value: string): void
  onRestore(): void
  onStart(): void
  onRetry?: () => void
  onSaveSnippet?: (text: string) => void
}

/** The review editor and the result for the current action. */
export function AiDockReviewArea({
  action,
  candidate,
  approved,
  selectedText,
  draft,
  contextProblem,
  profileIssue,
  sending,
  digesting,
  refusal,
  runner,
  run,
  copied,
  setCopied,
  setDraft,
  onRestore,
  onStart,
  onRetry,
  onSaveSnippet,
}: AiDockReviewAreaProps) {
  const { t } = useTranslation()
  return (
    <>
      {!candidate && action !== 'inspect-server-resource' && (
        <p
          className="text-sm text-muted-foreground"
          data-testid="ai-no-selection"
        >
          {t('ai.selectSomething')}
        </p>
      )}

      {action === 'inspect-server-resource' && !approved && (
        <AiDockPromptEditor
          draft={draft}
          problem={contextProblem}
          disabled={Boolean(profileIssue)}
          sending={sending}
          digesting={digesting}
          onDraftChange={setDraft}
          onSend={onStart}
        />
      )}

      {action !== 'inspect-server-resource' && selectedText && !approved && (
        <AiDockContextEditor
          originalText={selectedText}
          draft={draft}
          problem={contextProblem}
          disabled={Boolean(profileIssue)}
          sending={sending}
          digesting={digesting}
          onDraftChange={setDraft}
          onRestore={onRestore}
          onSend={onStart}
        />
      )}

      {refusal && (
        <p
          className="text-sm text-destructive"
          role="alert"
          data-testid="ai-refusal"
        >
          {refusal}
        </p>
      )}

      {approved && (
        <AiDockResult
          runner={runner}
          run={run}
          copied={copied}
          onCopied={() => setCopied(true)}
          onSaveSnippet={onSaveSnippet}
          onRetry={onRetry}
        />
      )}
    </>
  )
}
