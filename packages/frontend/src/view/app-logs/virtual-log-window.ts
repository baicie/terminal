export const VIRTUAL_ROW_HEIGHT = 44
export const VIRTUAL_OVERSCAN = 6
export const VIRTUAL_VIEWPORT_HEIGHT = 480

export function visibleRange(
  scrollTop: number,
  viewportHeight: number,
  rowHeight: number,
  count: number,
  overscan = VIRTUAL_OVERSCAN,
): { start: number; end: number } {
  if (count <= 0 || rowHeight <= 0) return { start: 0, end: 0 }
  const start = Math.min(
    count,
    Math.max(0, Math.floor(scrollTop / rowHeight) - overscan),
  )
  const end = Math.min(
    count,
    Math.ceil((scrollTop + viewportHeight) / rowHeight) + overscan,
  )
  return { start, end: Math.max(start, end) }
}

export function isNearBottom(
  metrics: {
    scrollTop: number
    clientHeight: number
    scrollHeight: number
  },
  threshold = 24,
): boolean {
  return (
    metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight <= threshold
  )
}
