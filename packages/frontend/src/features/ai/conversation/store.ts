import { useAppStore } from '@/store/app'
import { useRightPanelStore } from '@/store/right-panel-store'
import { ConversationThread } from './thread'

const threads = new Map<string, ConversationThread>()
let unsubscribeTabs: (() => void) | null = null

/** Stop a closed tab's thread, listeners and snapshots; keep open tabs intact. */
function settleOpenTabs(tabIds: readonly string[]): void {
  const open = new Set(tabIds)
  for (const [tabId, thread] of threads) {
    if (open.has(tabId)) continue
    thread.stop()
    thread.release()
    threads.delete(tabId)
  }
}

function watchTabs(): void {
  if (unsubscribeTabs || typeof window === 'undefined') return
  let previous = useAppStore.getState().tabs.map(tab => tab.id)
  settleOpenTabs(previous)
  unsubscribeTabs = useAppStore.subscribe(state => {
    const next = state.tabs.map(tab => tab.id)
    if (
      next.length === previous.length &&
      next.every((id, index) => id === previous[index])
    ) {
      return
    }
    previous = next
    settleOpenTabs(next)
  })
}

let unsubscribePanel: (() => void) | null = null

function watchPanel(): void {
  if (unsubscribePanel || typeof window === 'undefined') return
  unsubscribePanel = useRightPanelStore.subscribe(state => {
    if (state.rightPanel !== 'ai') return
    // The next dock mount reads the selection again; evict threads only when
    // their tab is gone, not when the panel merely switched views.
    settleOpenTabs(useAppStore.getState().tabs.map(tab => tab.id))
  })
}

export function threadForTab(tabId: string): ConversationThread {
  watchTabs()
  watchPanel()
  let thread = threads.get(tabId)
  if (!thread) {
    thread = new ConversationThread()
    threads.set(tabId, thread)
  }
  return thread
}

export function __resetConversationThreadsForTests(): void {
  unsubscribeTabs?.()
  unsubscribePanel?.()
  unsubscribeTabs = null
  unsubscribePanel = null
  for (const thread of threads.values()) thread.release()
  threads.clear()
}
