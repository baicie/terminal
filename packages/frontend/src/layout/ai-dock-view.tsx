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
import { profileProblem } from '@/features/ai/model-profile'
import { useAiDockReview } from '@/features/ai/use-ai-dock-review'
import { AiDockConfig } from './ai-dock-config'
import { AiDockReviewArea } from './ai-dock-review-area'
import { AiSaveSnippetDialog } from './ai-save-snippet-dialog'
import { AiDockHeader, AiDockNotice } from './ai-dock-chrome'
import { AiDockFeatureOff } from './ai-dock-feature-off'
import { AiDockResourceEntry } from './ai-dock-resource-entry'
import { AiDockLiveResource } from './ai-dock-live-resource'
import { AiDockDiagnostics } from './ai-dock-diagnostics'
import type { AiDockProps } from './ai-dock-props'

export function AiDock({
  runner,
  profiles,
  selectedText,
  sessionId,
  backendSessionId = null,
  hostId,
  sshSessionId = null,
  hostLabel = null,
  readActiveSshTarget,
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
  useEffect(() => {
    if (profiles.length === 0) return
    if (!profiles.some(candidate => candidate.id === profileId)) {
      setProfileId(profiles[0].id)
    }
  }, [profileId, profiles])
  const [action, setAction] = useState<AiAction>('explain-selection')
  const resourcePrompt = t('ai.resourcePromptDefault')
  const contextText =
    action === 'inspect-server-resource' ? resourcePrompt : selectedText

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
    selectedText: contextText,
    sessionId,
    backendSessionId,
    hostId,
    action,
    profile,
  })

  const profileIssue = profile ? profileProblem(profile) : t('ai.noProfile')

  if (available === false) {
    return (
      <AiDockFeatureOff
        onClose={onClose}
        resource={{
          hostId,
          sshSessionId,
          hostLabel,
          readActive: readActiveSshTarget,
        }}
      />
    )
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
          <AiDockResourceEntry
            hostId={hostId}
            sshSessionId={sshSessionId}
            hostLabel={hostLabel}
            readActive={readActiveSshTarget}
          />

          <AiDockDiagnostics
            hostId={hostId}
            sshSessionId={sshSessionId}
            hostLabel={hostLabel}
            readActive={readActiveSshTarget}
          />

          <AiDockLiveResource
            hostId={hostId}
            sessionId={sshSessionId}
            hostLabel={hostLabel}
            readActive={readActiveSshTarget}
          />

          <AiDockReviewArea
            action={action}
            candidate={candidate !== null}
            approved={approved !== null}
            selectedText={selectedText}
            draft={draft}
            contextProblem={contextProblem}
            profileIssue={profileIssue}
            sending={sending}
            digesting={digesting}
            refusal={refusal}
            runner={runner}
            run={run}
            copied={copied}
            setCopied={setCopied}
            setDraft={setDraft}
            onRestore={restore}
            onStart={() => void start()}
            onRetry={retry}
            onSaveSnippet={saveSnippet}
          />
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
