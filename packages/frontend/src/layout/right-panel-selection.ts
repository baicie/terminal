interface PublishedSelection {
  sessionId: string
  text: string
  backendSessionId: string | null
}

/**
 * A selection belongs to the AI thread only when it came from the active tab.
 * Letting a stale selection define the thread remounted the dock and disposed
 * an open resource surface.
 */
export function selectionForActiveTab(
  selection: PublishedSelection | null,
  activeTabId: string | null,
): PublishedSelection | null {
  return selection && selection.sessionId === activeTabId ? selection : null
}
