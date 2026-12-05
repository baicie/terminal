import { ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { SearchResult } from './command-palette-types'
import { getTypeBadgeClass, getTypeLabelKey } from './command-palette-utils'

interface CommandPaletteResultProps {
  result: SearchResult
  index: number
  selected: boolean
  shortcut?: string | null
  onSelect: (result: SearchResult) => void
  onHover: (index: number) => void
}

export function CommandPaletteResult({
  result,
  index,
  selected,
  shortcut,
  onSelect,
  onHover,
}: CommandPaletteResultProps) {
  const { t } = useTranslation()
  return (
    <Button
      variant="ghost"
      role="option"
      aria-selected={selected}
      aria-disabled={result.disabled || undefined}
      disabled={result.disabled}
      title={result.disabled ? result.disabledReason : undefined}
      data-palette-result-index={index}
      className={cn(
        'h-auto w-full justify-start gap-3 px-3 py-3',
        selected
          ? 'border border-primary/20 bg-primary/10'
          : 'hover:bg-muted/50',
      )}
      onClick={() => onSelect(result)}
      onMouseEnter={() => onHover(index)}
    >
      <span
        className={cn(
          'shrink-0',
          selected ? 'text-primary' : 'text-muted-foreground',
        )}
      >
        {result.icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className={cn('truncate font-medium', selected && 'text-primary')}>
          {result.title}
        </div>
        {result.disabled && result.disabledReason ? (
          <div className="truncate text-xs text-muted-foreground">
            {result.disabledReason}
          </div>
        ) : result.description || result.hint ? (
          <div className="truncate text-xs text-muted-foreground">
            {result.description || result.hint}
          </div>
        ) : null}
      </div>
      {shortcut ? (
        <kbd
          className="shrink-0 rounded border border-border/60 bg-secondary/50 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
          data-testid="palette-shortcut"
        >
          {shortcut}
        </kbd>
      ) : (
        <span
          className={cn(
            'shrink-0 rounded px-2 py-0.5 text-xs',
            getTypeBadgeClass(result.type),
          )}
        >
          {t(getTypeLabelKey(result.type))}
        </span>
      )}
      <ChevronRight
        className={cn(
          'size-4 shrink-0',
          selected ? 'text-primary' : 'text-muted-foreground',
        )}
      />
    </Button>
  )
}
