import { ConversationThread } from './thread'

const threads = new Map<string, ConversationThread>()

export function threadForTab(tabId: string): ConversationThread {
  let thread = threads.get(tabId)
  if (!thread) {
    thread = new ConversationThread()
    threads.set(tabId, thread)
  }
  return thread
}

export function __resetConversationThreadsForTests(): void {
  threads.clear()
}
