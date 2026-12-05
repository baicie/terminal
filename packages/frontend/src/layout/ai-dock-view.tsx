/**
 * The AI dock's body: profile/action, the approved text, and the result.
 *
 * `AiRunner` owns every check and every state transition; this component only renders
 * them. The destination is always visible, the preview is never implied by selection,
 * an empty answer is shown as empty, and a generated command carries its risk flags.
 */

import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollArea } from '@/components/ui/scroll-area'
import { toast } from '@/components/ui/sonner'
import {
  isRunning,
  type AiAction,
  type AiRun,
} from '@/features/ai/ai-run-state'
import {
  profileProblem,
  type ModelProfilePublic,
} from '@/features/ai/model-profile'
import type { AiRunner } from '@/features/ai/ai-runner'
import { useAiDockReview } from '@/features/ai/use-ai-dock-review'
import { AiDockResult } from './ai-dock-result'
import { AiDockConfig } from './ai-dock-config'
import { AiDockContextEditor } from './ai-dock-context-editor'
import { AiSaveSnippetDialog } from './ai-save-snippet-dialog'
import { AiDockHeader, AiDockNotice } from './ai-dock-chrome'
import { AiDockFeatureOff } from './ai-dock-feature-off'

interface AiDockProps {
  runner: AiRunner
  profiles: ModelProfilePublic[]
  /** The text the user has selected, or null. Never read implicitly. */
  selectedText: string | null
  /** The session the selection came from, for the binding check. */
  sessionId: string | null
  /** The backend session behind the selection; see `buildContext`. */
  backendSessionId?: string | null
  hostId: string | null
  onClose: () => void
  /** Called when the user asks to save a draft as a snippet. */
  onSaveSnippet?: (text: string) => void
  /** `false` when this build was compiled without the AI transport. */
  available?: boolean | null
}

export function AiDock({
  runner,
  profiles,
  selectedText,
  sessionId,
  backendSessionId = null,
  hostId,
  onClose,
  onSaveSnippet,
  available = null,
}: AiDockProps) {
  const { t } = useTranslation()
  const [run, setRun] = useState<AiRun>(() => runner.current())
  const [savingText, setSavingText] = useState<string | null>(null)
  // The runner owns the state; this only mirrors it for rendering.
  useEffect(() => runner.subscribe(setRun), [runner])
  // Closing the dock is a cancel gesture for a request that is still in flight. The
  // terminal state stays per run id, so opening the dock again can say what happened.
  useEffect(
    () => () => {
      if (isRunning(runner.current())) runner.cancel()
    },
    [runner],
  )
  const [profileId, setProfileId] = useState<string>(
    () => profiles[0]?.id ?? '',
  )
  const [action, setAction] = useState<AiAction>('explain-selection')

  const profile = useMemo(
    () => profiles.find(candidate => candidate.id === profileId) ?? null,
    [profiles, profileId],
  )

  const {
    draft,
    setDraft,
    approved,
    refusal,
    copied,
    setCopied,
    sending,
    digesting,
    candidate,
    contextProblem,
    start,
    restore,
    retry,
  } = useAiDockReview({
    runner,
    selectedText,
    sessionId,
    backendSessionId,
    hostId,
    action,
    profile,
  })

  const profileIssue = profile ? profileProblem(profile) : t('ai.noProfile')

  if (available === false) {
    return <AiDockFeatureOff onClose={onClose} />
  }

  const saveSnippet = (text: string) => {
    if (onSaveSnippet) {
      onSaveSnippet(text)
      return
    }
    setSavingText(text)
  }

  return (
    <div className="flex h-full flex-col" data-testid="ai-dock">
      <AiDockHeader onClose={onClose} />

      <AiDockConfig
        profiles={profiles}
        profileId={profileId}
        onProfileChange={setProfileId}
        profile={profile}
        profileIssue={profileIssue}
        action={action}
        onActionChange={setAction}
      />

      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-3 p-3">
          {!candidate && (
            <p
              className="text-sm text-muted-foreground"
              data-testid="ai-no-selection"
            >
              {t('ai.selectSomething')}
            </p>
          )}

          {selectedText && !approved && (
            <AiDockContextEditor
              originalText={selectedText}
              draft={draft}
              problem={contextProblem}
              disabled={Boolean(profileIssue)}
              sending={sending}
              digesting={digesting}
              onDraftChange={setDraft}
              onRestore={restore}
              onSend={() => void start()}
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
              onSaveSnippet={saveSnippet}
              onRetry={retry}
            />
          )}
        </div>
      </ScrollArea>

      <AiDockNotice />

      <AiSaveSnippetDialog
        open={savingText !== null}
        text={savingText ?? ''}
        onOpenChange={open => {
          if (!open) setSavingText(null)
        }}
        onSaved={() => {
          setSavingText(null)
          toast.success(t('ai.snippetSaved'))
        }}
      />
    </div>
  )
}
