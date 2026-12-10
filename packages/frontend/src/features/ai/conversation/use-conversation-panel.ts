import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useTranslation } from 'react-i18next'
import { useAppStore } from '@/store/app'
import { labelsFor } from '@/features/genui/resource-labels'
import type { AiDockProps } from '@/layout/ai-dock-props'
import { conversationOwnerKey } from './model'
import { threadForTab } from './store'
import { copyConversationText } from './ConversationPanelCopy'
import { useConversationFocus, useFollowLatest } from './use-conversation-shell'
import { useChatTranslate } from './use-chat-translate'
import type { ConversationTurn } from './types'

export function useConversationPanel(props: AiDockProps) {
  const { t: product } = useTranslation()
  const chat = useChatTranslate()
  const tabId =
    props.sessionId ?? useAppStore.getState().activeTabId ?? 'no-tab'
  const thread = useMemo(() => threadForTab(tabId), [tabId])
  const state = useSyncExternalStore(thread.subscribe, thread.snapshot)
  const [profileId, setProfileId] = useState(() => props.profiles[0]?.id ?? '')
  const [view, setView] = useState<'chat' | 'reports'>('chat')
  const [tools, setTools] = useState(false)
  const [attach, setAttach] = useState(Boolean(props.selectedText))
  const [manualCopy, setManualCopy] = useState('')
  const following = useRef(true)
  const scroll = useRef<HTMLDivElement>(null)
  const destination = useRef<string | null>(null)
  const labels = useMemo(() => labelsFor(product), [product])
  const profile = useMemo(
    () =>
      props.profiles.find(candidate => candidate.id === profileId) ??
      props.profiles[0] ??
      null,
    [profileId, props.profiles],
  )
  const busy = state.activeId !== null
  const reports = state.turns.filter(
    turn => turn.status === 'done' && turn.sample,
  )
  const activeTurn =
    state.turns.find(turn => turn.id === state.activeId) ?? null
  const referenceTimes = thread
    .references(state.draft)
    .map(reading => new Date(reading.observedAt).toLocaleTimeString())
  const owner = conversationOwnerKey(tabId, props.backendSessionId ?? null)
  const profileMissing =
    props.profiles.length > 0 &&
    !props.profiles.some(item => item.id === profileId)
  const destinationKey = profile
    ? `${profile.id}|${profile.endpoint}|${profile.modelId}`
    : null

  useEffect(() => {
    if (profileMissing) setProfileId(props.profiles[0].id)
  }, [profileMissing, props.profiles])
  useEffect(() => {
    const previous = destination.current
    destination.current = destinationKey
    if (previous === null || previous === destinationKey) return
    /*
     * A profile can change without the user reopening the picker: the selected
     * row may disappear, or an edit can change its endpoint/model. The effective
     * destination is what matters; never carry the old context to it.
     */
    thread.stop()
    thread.forgetAttachments()
    setAttach(false)
  }, [destinationKey, thread])
  useEffect(() => setAttach(Boolean(props.selectedText)), [props.selectedText])
  useConversationFocus(tabId, tools, thread)
  useLayoutEffect(() => {
    thread.bind({
      runner: props.runner,
      profile,
      hostId: props.hostId,
      tabId,
      backendSessionId: props.backendSessionId ?? null,
      hostLabel: props.hostLabel ?? null,
      selectedText: attach ? props.selectedText : null,
    })
  }, [
    attach,
    profile,
    props.backendSessionId,
    props.hostId,
    props.hostLabel,
    props.runner,
    props.selectedText,
    tabId,
    thread,
  ])
  useFollowLatest(view, state, following, scroll)

  return {
    chat,
    state,
    thread,
    profile,
    view,
    setView,
    tools,
    setTools,
    attach,
    setAttach,
    manualCopy,
    setManualCopy,
    following,
    scroll,
    labels,
    busy,
    reports,
    activeTurn,
    referenceTimes,
    owner,
    changeProfile: (next: string) => {
      if (next === profile?.id) return
      if (busy) thread.stop()
      thread.forgetAttachments()
      setAttach(false)
      setProfileId(next)
    },
    copy: (text: string) =>
      copyConversationText(text, chat('copied'), setManualCopy),
    submit: () => {
      if (busy) thread.stop()
      else
        void thread.send(
          state.draft,
          'chat',
          attach ? props.selectedText : null,
        )
    },
    inspect: () =>
      void thread.send(chat('inspectPrompt'), 'inspect-server-resource'),
    quote: (id: number) => {
      setView('chat')
      thread.quote(id, chat('followPrompt'))
    },
    retry: (turn: ConversationTurn) =>
      void thread.send(
        turn.question,
        turn.action,
        turn.action === 'chat' && attach ? props.selectedText : null,
      ),
  }
}
