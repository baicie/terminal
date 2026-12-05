import type { TFunction } from 'i18next'
import type { ResultType, SearchResult } from './command-palette-types'

export function fuzzyScore(pattern: string, text: string): number {
  if (!pattern) return 1
  const lowerPattern = pattern.toLowerCase()
  const lowerText = text.toLowerCase()
  if (lowerText.startsWith(lowerPattern)) return 100 + pattern.length
  if (lowerText.includes(lowerPattern)) return 50 + pattern.length / text.length

  let patternIndex = 0
  let consecutive = 0
  let score = 0
  for (
    let index = 0;
    index < text.length && patternIndex < pattern.length;
    index++
  ) {
    if (lowerText[index] === lowerPattern[patternIndex]) {
      patternIndex++
      consecutive++
      score += consecutive * 2
    } else {
      consecutive = 0
    }
  }
  return patternIndex < pattern.length ? 0 : score
}

export function fuzzyMatch(pattern: string, text: string): boolean {
  return fuzzyScore(pattern, text) > 0
}

export function formatTimeAgo(timestamp: number, t: TFunction): string {
  const minutes = Math.floor((Date.now() - timestamp) / 60000)
  if (minutes < 1) return t('cmdHistory.justNow')
  if (minutes < 60) return t('cmdHistory.minAgo', { count: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t('cmdHistory.hoursAgo', { count: hours })
  return t('cmdHistory.daysAgo', { count: Math.floor(hours / 24) })
}

export function getTypeBadgeClass(type: ResultType): string {
  switch (type) {
    case 'host':
      return 'bg-blue-500/10 text-blue-500'
    case 'sftp':
      return 'bg-teal-500/10 text-teal-500'
    case 'snippet':
      return 'bg-green-500/10 text-green-500'
    case 'history':
      return 'bg-orange-500/10 text-orange-500'
    case 'workspace':
      return 'bg-violet-500/10 text-violet-500'
    case 'open-tab':
      return 'bg-cyan-500/10 text-cyan-500'
    case 'closed-tab':
      return 'bg-muted text-muted-foreground'
    case 'settings':
      return 'bg-slate-500/10 text-slate-500'
    default:
      return 'bg-purple-500/10 text-purple-500'
  }
}

export function getTypeLabelKey(type: ResultType): string {
  switch (type) {
    case 'host':
      return 'cmdPalette.typeHost'
    case 'sftp':
      return 'cmdPalette.typeSftp'
    case 'snippet':
      return 'cmdPalette.typeSnippet'
    case 'history':
      return 'cmdPalette.typeHistory'
    case 'workspace':
      return 'cmdPalette.typeWorkspace'
    case 'open-tab':
      return 'cmdPalette.typeTab'
    case 'closed-tab':
      return 'cmdPalette.typeClosed'
    case 'action':
      return 'cmdPalette.typeAction'
    case 'settings':
      return 'cmdPalette.typeSettings'
  }
}

const PALETTE_TYPE_ORDER: ResultType[] = [
  'action',
  'host',
  'sftp',
  'snippet',
  'history',
  'open-tab',
  'closed-tab',
  'workspace',
  'settings',
]

function paletteTypeRank(type: ResultType): number {
  const rank = PALETTE_TYPE_ORDER.indexOf(type)
  return rank === -1 ? PALETTE_TYPE_ORDER.length : rank
}

/**
 * Keep one result type per contiguous block.
 *
 * The reference groups a mixed palette into Commands, Hosts, Files, Recent,
 * Snippets and Settings. Sorting by type first makes the section headers in the
 * dialog truthful; score still orders items inside a block.
 */
export function sortPaletteResultsByType(
  results: SearchResult[],
): SearchResult[] {
  return [...results].sort((a, b) => {
    const rank = paletteTypeRank(a.type) - paletteTypeRank(b.type)
    return rank !== 0 ? rank : (b.score ?? 0) - (a.score ?? 0)
  })
}

export interface PaletteResultGroup {
  type: ResultType
  items: Array<{ result: SearchResult; index: number }>
}

/** Group already-sorted results without losing the flat keyboard index. */
export function groupPaletteResults(
  results: SearchResult[],
): PaletteResultGroup[] {
  const groups: PaletteResultGroup[] = []
  results.forEach((result, index) => {
    const last = groups[groups.length - 1]
    if (last?.type === result.type) {
      last.items.push({ result, index })
      return
    }
    groups.push({ type: result.type, items: [{ result, index }] })
  })
  return groups
}

export function getTypeGroupLabelKey(type: ResultType): string {
  switch (type) {
    case 'action':
      return 'cmdPalette.groupActions'
    case 'host':
      return 'cmdPalette.hosts'
    case 'sftp':
      return 'cmdPalette.sftp'
    case 'snippet':
      return 'cmdPalette.snippets'
    case 'history':
      return 'cmdPalette.history'
    case 'open-tab':
      return 'cmdPalette.groupOpenTabs'
    case 'closed-tab':
      return 'cmdPalette.closedTabs'
    case 'workspace':
      return 'cmdPalette.workspaces'
    case 'settings':
      return 'cmdPalette.settings'
  }
}

/** Platform-friendly shortcut label for a palette row. */
export function formatShortcutKeys(keys: string[], isMac: boolean): string {
  return keys
    .map(key => {
      if (!isMac) return key
      if (key === 'Ctrl' || key === 'Meta') return '⌘'
      if (key === 'Shift') return '⇧'
      if (key === 'Alt') return '⌥'
      return key
    })
    .join(isMac ? '' : '+')
}

export type PaletteKeyAction =
  | { type: 'none' }
  | { type: 'move'; delta: 1 | -1 }
  | { type: 'select' }
  | { type: 'close' }
  | { type: 'tab'; direction: 1 | -1 }

interface PaletteKeyEvent {
  key: string
  shiftKey?: boolean
  /** Deprecated, but 229 is the only signal some IMEs provide. */
  keyCode?: number
  nativeEvent?: { isComposing?: boolean }
}

/**
 * The keyboard rules, separated from the component so the IME guard can be tested
 * without a WebView. While an IME is composing, no palette action may run: Enter is
 * confirming a candidate, and arrows are moving through the candidate list.
 */
export function paletteKeyAction(event: PaletteKeyEvent): PaletteKeyAction {
  if (event.nativeEvent?.isComposing || event.keyCode === 229) {
    return { type: 'none' }
  }
  switch (event.key) {
    case 'ArrowDown':
      return { type: 'move', delta: 1 }
    case 'ArrowUp':
      return { type: 'move', delta: -1 }
    case 'Enter':
      return { type: 'select' }
    case 'Escape':
      return { type: 'close' }
    case 'Tab':
      return { type: 'tab', direction: event.shiftKey ? -1 : 1 }
    default:
      return { type: 'none' }
  }
}
