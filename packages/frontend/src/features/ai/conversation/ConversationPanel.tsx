import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '@/components/ui/sonner'
import { useAppStore } from '@/store/app'
import { labelsFor } from '@/features/genui/resource-labels'
import type { AiDockProps } from '@/layout/ai-dock-props'
import { ConversationComposer } from './ConversationComposer'
import { ConversationCopyDialog } from './ConversationCopyDialog'
import { ConversationHeader } from './ConversationHeader'
import { ConversationProfilePicker } from './ConversationProfilePicker'
import { ConversationReaderArea } from './ConversationReaderArea'
import { profileProblem } from '../model-profile'
import { threadForTab } from './store'
import { conversationOwnerKey } from './model'
import { useConversationFocus, useFollowLatest } from './use-conversation-shell'
import { useChatTranslate } from './use-chat-translate'

interface ConversationPanelProps extends AiDockProps {
  original: ReactNode
}

export function ConversationPanel({
  runner,
  profiles,
  available,
  selectedText,
  sessionId,
  backendSessionId = null,
  hostId,
  sshSessionId = null,
  hostLabel = null,
  readActiveSshTarget,
  onClose,
  original,
}: ConversationPanelProps) {
  const { t: product } = useTranslation()
  const chat = useChatTranslate()
  const tabId = sessionId ?? useAppStore.getState().activeTabId ?? 'no-tab'
  const thread = useMemo(() => threadForTab(tabId), [tabId])
  const state = useSyncExternalStore(thread.subscribe, thread.snapshot)
  const [profileId, setProfileId] = useState(() => profiles[0]?.id ?? '')
  const [view, setView] = useState<'chat' | 'reports'>('chat')
  const [tools, setTools] = useState(false)
  const [attach, setAttach] = useState(Boolean(selectedText))
  const [manualCopy, setManualCopy] = useState('')
  const following = useRef(true)
  const scroll = useRef<HTMLDivElement>(null)
  const labels = useMemo(() => labelsFor(product), [product])
  const profile = useMemo(
    () => profiles.find(candidate => candidate.id === profileId) ?? profiles[0] ?? null,
    [profileId, profiles],
  )
  const busy = state.activeId !== null
  const reports = state.turns.filter(turn => turn.status === 'done' && turn.sample)
  const references = thread.references(state.draft)
  const owner = conversationOwnerKey(tabId, backendSessionId)

  useEffect(() => {
    if (profiles.length > 0 && !profiles.some(item => item.id === profileId)) {
      setProfileId(profiles[0].id)
    }
  }, [profileId, profiles])
  useEffect(() => setAttach(Boolean(selectedText)), [selectedText])
  useConversationFocus(tabId, tools, thread)
  useLayoutEffect(() => {
    thread.bind({
      runner,
      profile,
      hostId,
      tabId,
      backendSessionId,
      hostLabel,
      selectedText: attach ? selectedText : null,
    })
  }, [
    attach,
    backendSessionId,
    hostId,
    hostLabel,
    profile,
    runner,
    selectedText,
    tabId,
    thread,
  ])
  useFollowLatest(view, state, following, scroll)

  if (available === false) return <>{original}</>
  if (tools) {
    return (
      <div className="flex h-full flex-col">
        <button
          type="button"
          className="m-1 w-fit rounded border px-2 py-1 text-xs"
          onClick={() => setTools(false)}
        >
          {chat('back')}
        </button>
        <div className="min-h-0 flex-1">{original}</div>
      </div>
    )
  }

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(chat('copied'))
    } catch {
      setManualCopy(text)
    }
  }
  const submit = () => {
    if (busy) thread.stop()
    else void thread.send(state.draft, 'chat')
  }

  return (
    <section
      className="flex h-full min-w-0 flex-col overflow-hidden bg-background text-foreground"
      data-testid="ai-dock"
      data-conversation
    >
      <ConversationHeader
        t={chat}
        view={view}
        reportCount={reports.length}
        busy={busy}
        onView={setView}
        onTools={() => {
          thread.stop()
          setTools(true)
        }}
        onClear={() => thread.clear()}
        onClose={onClose}
      />
      <ConversationProfilePicker
        t={chat}
        profiles={profiles}
        profileId={profile?.id ?? ''}
        profile={profile}
        issue={profile ? profileProblem(profile) : chat('noProfile')}
        onProfileChange={setProfileId}
      />
      <ConversationReaderArea
        t={chat}
        view={view}
        turns={state.turns}
        reports={reports}
        owner={owner}
        busy={busy}
        labels={labels}
        liveProps={{
          hostId,
          sessionId: sshSessionId,
          hostLabel,
          readActive: readActiveSshTarget,
        }}
        scrollRef={scroll}
        following={following}
        onInspect={() =>
          void thread.send(chat('inspectPrompt'), 'inspect-server-resource')
        }
        onCopy={text => void copy(text)}
        onQuote={id => {
          setView('chat')
          thread.quote(id, chat('followPrompt'))
        }}
        onRetry={turn => void thread.send(turn.question, turn.action)}
      />
      <ConversationComposer
        t={chat}
        draft={state.draft}
        busy={busy}
        selectedText={attach ? selectedText : null}
        references={references.map(reading => new Date(reading.observedAt).toLocaleTimeString())}
        disabled={!profile}
        onDraft={value => thread.draft(value)}
        onSend={submit}
        onStop={() => thread.stop()}
        onInspect={() => void thread.send(chat('inspectPrompt'), 'inspect-server-resource')}
        onRemoveSelection={() => setAttach(false)}
        onRemoveReferences={() => thread.removeRefs()}
      />
      <ConversationCopyDialog
        t={chat}
        value={manualCopy}
        onClose={() => setManualCopy('')}
      />
    </section>
  )
}
