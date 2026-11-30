import type { Tab } from '@/types'
import type { KeyboardEvent } from 'react'
import { ArrowLeft, ArrowRight, Columns2, Rows2, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { cn } from '@/lib/utils'
import { TabConnectionStatus } from './tab-connection-status'
import { SplitStatus } from './tab-split-status'

interface MenuTabItemProps {
  tab: Tab
  index: number
  active: boolean
  displayLabel: string
  canMoveLeft: boolean
  canMoveRight: boolean
  canSplit: boolean
  split: boolean
  activeRef: React.Ref<HTMLDivElement> | undefined
  onActivate: (tabId: string) => void
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, index: number) => void
  onMove: (tabId: string, direction: 'left' | 'right') => void
  onSplit: (tabId: string, orientation: 'horizontal' | 'vertical') => void
  onCloseSplit: (tabId: string) => void
  onClose: (tabId: string) => void
}

/**
 * One tab in the strip: the tab button, its context menu and the close control.
 *
 * ## Why it is its own file
 *
 * `tabs.tsx` was at 200 lines with the strip's own logic; adding the close control's
 * `data-testid` and `data-tab-type` pushed it to 205 and the source-size gate caught
 * it. Splitting the item is the repository's own rule for this, and the boundary is a
 * real one: everything here is about one tab, while what stays behind is about the
 * list — ordering, keyboard navigation, and the split bookkeeping that decides which
 * moves and splits are legal.
 *
 * ## Why the close control carries an id
 *
 * Its only identity used to be `aria-label`, whose embedded name the **remote shell**
 * rewrites through OSC 0/2 while the user works. `scripts/gui-spec-tab-identity.test.mjs`
 * forbids selecting a tab by that string, and the guard cannot tell "found the close
 * control" from "found the tab" — both read `aria-label` in a comparison. The
 * `data-testid` plus the same `data-tab-type` the tab carries is what makes the control
 * addressable without the name.
 */
export function MenuTabItem({
  tab,
  index,
  active,
  displayLabel,
  canMoveLeft,
  canMoveRight,
  canSplit,
  split,
  activeRef,
  onActivate,
  onKeyDown,
  onMove,
  onSplit,
  onCloseSplit,
  onClose,
}: MenuTabItemProps) {
  const { t } = useTranslation()
  return (
    <div
      ref={activeRef}
      role="presentation"
      className="group flex h-11 max-w-52 shrink-0 items-center sm:h-8"
    >
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            role="tab"
            aria-selected={active}
            aria-label={displayLabel}
            data-tab-type={tab.type}
            tabIndex={active ? 0 : -1}
            className={cn(
              'h-11 min-w-11 flex-1 touch-manipulation justify-start gap-1 rounded-r-none px-2 font-normal sm:h-8 sm:min-w-0',
              active
                ? 'bg-secondary text-foreground'
                : 'text-muted-foreground hover:bg-secondary/60 hover:text-foreground',
            )}
            onClick={() => onActivate(tab.id)}
            onKeyDown={event => onKeyDown(event, index)}
            data-tauri-drag-region="false"
          >
            <TabConnectionStatus status={tab.connectionStatus} />
            <SplitStatus tab={tab} />
            <span className="min-w-0 flex-1 truncate">{displayLabel}</span>
          </Button>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-52">
          <ContextMenuGroup>
            <ContextMenuItem disabled={!canMoveLeft} onSelect={() => onMove(tab.id, 'left')}>
              <ArrowLeft />
              {t('tabs.moveLeft')}
            </ContextMenuItem>
            <ContextMenuItem disabled={!canMoveRight} onSelect={() => onMove(tab.id, 'right')}>
              <ArrowRight />
              {t('tabs.moveRight')}
            </ContextMenuItem>
          </ContextMenuGroup>
          <ContextMenuSeparator />
          <ContextMenuGroup>
            <ContextMenuItem
              disabled={!canSplit}
              onSelect={() => {
                if (canSplit) onSplit(tab.id, 'horizontal')
              }}
            >
              <Columns2 />
              {t('tabs.splitHorizontal')}
            </ContextMenuItem>
            <ContextMenuItem
              disabled={!canSplit}
              onSelect={() => {
                if (canSplit) onSplit(tab.id, 'vertical')
              }}
            >
              <Rows2 />
              {t('tabs.splitVertical')}
            </ContextMenuItem>
            <ContextMenuItem disabled={!split} onSelect={() => onCloseSplit(tab.id)}>
              <X />
              {t('tabs.closeSplit')}
            </ContextMenuItem>
          </ContextMenuGroup>
          <ContextMenuSeparator />
          <ContextMenuItem variant="destructive" onSelect={() => onClose(tab.id)}>
            <X />
            {t('terminal.closeTab')}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className={cn(
          'size-11 shrink-0 touch-manipulation rounded-l-none text-muted-foreground opacity-100 sm:size-8 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100',
          active && 'bg-secondary sm:opacity-100',
        )}
        aria-label={t('tabs.closeNamed', { name: displayLabel })}
        onClick={() => onClose(tab.id)}
        data-tauri-drag-region="false"
        data-testid="tab-close"
        data-tab-type={tab.type}
      >
        <X />
      </Button>
    </div>
  )
}
