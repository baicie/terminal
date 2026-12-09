import { useEffect, useLayoutEffect, type RefObject } from 'react'
import { useAppStore } from '@/store/app'
import { useRightPanelStore } from '@/store/right-panel-store'
import type { ConversationThread } from './thread'
import type { ConversationState } from './types'

export function useConversationFocus(
  tabId: string,
  tools: boolean,
  thread: ConversationThread,
): void {
  useEffect(() => () => thread.stop(), [thread])
  useEffect(() => {
    if (tools) return
    document
      .querySelector<HTMLTextAreaElement>('[data-conversation-draft]')
      ?.focus({ preventScroll: true })
  }, [tabId, tools])
  useEffect(
    () => () => {
      queueMicrotask(() => {
        if (
          useRightPanelStore.getState().rightPanel === 'none' &&
          useAppStore.getState().activeTabId === tabId
        ) {
          document
            .querySelector<HTMLElement>(
              '[data-terminal-workbench]:not([aria-hidden="true"]) [data-active="true"] .xterm-helper-textarea',
            )
            ?.focus({ preventScroll: true })
        }
      })
    },
    [tabId],
  )
}

export function useFollowLatest(
  view: 'chat' | 'reports',
  state: ConversationState,
  following: RefObject<boolean>,
  scroll: RefObject<HTMLDivElement | null>,
): void {
  useLayoutEffect(() => {
    if (following.current && view === 'chat' && scroll.current) {
      scroll.current.scrollTop = scroll.current.scrollHeight
    }
  }, [following, scroll, state.turns, view])
}
