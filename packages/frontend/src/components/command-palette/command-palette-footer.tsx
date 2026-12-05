import { ArrowLeftRight, CornerDownLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { SearchResult } from './command-palette-types'

interface CommandPaletteFooterProps {
  selected?: SearchResult
  resultCount: number
  onOpen: () => void
  onSwitchScope: () => void
  t: (key: string, options?: Record<string, unknown>) => string
}

export function CommandPaletteFooter({
  selected,
  resultCount,
  onOpen,
  onSwitchScope,
  t,
}: CommandPaletteFooterProps) {
  return (
    <div className="border-t bg-muted/30">
      <div className="flex items-center gap-1.5 border-b px-3 py-1.5">
        <Button
          size="sm"
          variant="ghost"
          className="h-7 gap-1.5 px-2 text-xs"
          disabled={!selected}
          onClick={onOpen}
          data-testid="palette-open"
        >
          <CornerDownLeft className="size-3.5" />
          {t('cmdPalette.open')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 gap-1.5 px-2 text-xs"
          onClick={onSwitchScope}
          data-testid="palette-switch-scope"
        >
          <ArrowLeftRight className="size-3.5" />
          {t('cmdPalette.switchScope')}
        </Button>
        <span className="ml-auto text-xs text-muted-foreground">
          {t('cmdPalette.results', { count: resultCount })}
        </span>
      </div>
      <div className="flex items-center gap-4 px-4 py-2 text-xs text-muted-foreground">
        <span>
          <kbd className="px-1.5 py-0.5 bg-muted rounded text-[10px]">↑↓</kbd>{' '}
          {t('cmdPalette.navigate')}
        </span>
        <span>
          <kbd className="px-1.5 py-0.5 bg-muted rounded text-[10px]">
            Enter
          </kbd>{' '}
          {t('cmdPalette.select')}
        </span>
        <span>
          <kbd className="px-1.5 py-0.5 bg-muted rounded text-[10px]">Tab</kbd>{' '}
          {t('cmdPalette.switchTabs')}
        </span>
        <span>
          <kbd className="px-1.5 py-0.5 bg-muted rounded text-[10px]">Esc</kbd>{' '}
          {t('cmdPalette.close')}
        </span>
      </div>
    </div>
  )
}
