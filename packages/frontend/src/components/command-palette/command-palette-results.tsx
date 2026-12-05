import { shortcutsService } from '@/service/shortcuts'
import { CommandPaletteResult } from './command-palette-result'
import type { SearchResult } from './command-palette-types'
import {
  formatShortcutKeys,
  getTypeGroupLabelKey,
  groupPaletteResults,
} from './command-palette-utils'

interface CommandPaletteResultsProps {
  results: SearchResult[]
  selectedIndex: number
  onSelect: (result: SearchResult) => void
  onHover: (index: number) => void
  t: (key: string, options?: Record<string, unknown>) => string
}

export function CommandPaletteResults({
  results,
  selectedIndex,
  onSelect,
  onHover,
  t,
}: CommandPaletteResultsProps) {
  const groups = groupPaletteResults(results)
  const isMac =
    typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
  const shortcutFor = (result: SearchResult): string | null => {
    if (result.type !== 'action') return null
    const action = (result.data as { action?: string }).action
    if (!action) return null
    const shortcut = shortcutsService.getShortcutByAction(action)
    return shortcut?.enabled
      ? formatShortcutKeys(shortcut.keys, isMac)
      : null
  }
  return (
    <div className="flex flex-col gap-2">
      {groups.map(group => {
        const label = t(getTypeGroupLabelKey(group.type))
        return (
          <div
            key={`${group.type}-${group.items[0]?.index ?? 0}`}
            role="group"
            aria-label={label}
          >
            <div className="flex items-center justify-between px-3 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              <span>{label}</span>
              <span>
                {t('cmdPalette.groupCount', { count: group.items.length })}
              </span>
            </div>
            <div className="flex flex-col gap-1">
              {group.items.map(({ result, index }) => (
                <CommandPaletteResult
                  key={result.id}
                  result={result}
                  index={index}
                  selected={index === selectedIndex}
                  shortcut={shortcutFor(result)}
                  onSelect={onSelect}
                  onHover={onHover}
                />
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}
