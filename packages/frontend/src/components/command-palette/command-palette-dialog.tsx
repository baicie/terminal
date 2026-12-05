import { Search } from 'lucide-react'
import type { RefObject } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { CommandPaletteFooter } from './command-palette-footer'
import { CommandPaletteResults } from './command-palette-results'
import type {
  PaletteTab,
  PaletteTabItem,
  SearchResult,
} from './command-palette-types'

interface CommandPaletteDialogProps {
  open: boolean
  onClose: () => void
  inputRef: RefObject<HTMLInputElement | null>
  resultsRef: RefObject<HTMLDivElement | null>
  query: string
  setQuery: (query: string) => void
  activeTab: PaletteTab
  setActiveTab: (tab: PaletteTab) => void
  allTabs: PaletteTabItem[]
  results: SearchResult[]
  selectedIndex: number
  setSelectedIndex: (index: number) => void
  loading: boolean
  onKeyDown: (event: React.KeyboardEvent) => void
  onSelect: (result: SearchResult) => void
  t: (key: string, options?: Record<string, unknown>) => string
}

export function CommandPaletteDialog({
  open,
  onClose,
  inputRef,
  resultsRef,
  query,
  setQuery,
  activeTab,
  setActiveTab,
  allTabs,
  results,
  selectedIndex,
  setSelectedIndex,
  loading,
  onKeyDown,
  onSelect,
  t,
}: CommandPaletteDialogProps) {
  const activeTabLabel =
    allTabs.find(tab => tab.key === activeTab)?.label ?? activeTab
  const selected = results[selectedIndex]
  const switchScope = () => {
    const keys = allTabs.map(tab => tab.key)
    const index = keys.indexOf(activeTab)
    setActiveTab(keys[(index + 1) % keys.length])
  }
  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        if (!next) onClose()
      }}
    >
      <DialogContent className="max-w-3xl w-[calc(100vw-2rem)] p-0 gap-0 overflow-hidden sm:max-w-3xl">
        <DialogHeader className="sr-only">
          <DialogTitle>{t('cmdPalette.title')}</DialogTitle>
        </DialogHeader>
        <div className="p-4 border-b">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              ref={inputRef}
              placeholder={t('cmdPalette.placeholder')}
              aria-label={t('cmdPalette.placeholder')}
              className="pl-10 text-base"
              value={query}
              onChange={event => setQuery(event.target.value)}
              onKeyDown={onKeyDown}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        </div>
        <div className="flex border-b bg-muted/30 overflow-x-auto">
          {allTabs.map(tab => (
            <Button
              key={tab.key}
              variant="ghost"
              size="sm"
              onClick={() => setActiveTab(tab.key)}
              aria-pressed={activeTab === tab.key}
              className={cn(
                'h-auto shrink-0 gap-1.5 rounded-none px-3 py-2 text-sm',
                activeTab === tab.key
                  ? 'rounded-t-md border-b-2 border-primary bg-background'
                  : 'hover:bg-muted/50',
              )}
            >
              {tab.icon}
              {tab.label}
            </Button>
          ))}
        </div>
        <div
          ref={resultsRef}
          role="listbox"
          aria-label={t('cmdPalette.results', { count: results.length })}
          className="max-h-[400px] overflow-y-auto p-2"
        >
          {loading ? (
            <div className="text-center text-muted-foreground py-8">
              {t('cmdPalette.searching')}
            </div>
          ) : results.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-8 text-center text-muted-foreground">
              <span>
                {query
                  ? t('cmdPalette.noResults', { query })
                  : activeTab === 'all'
                    ? t('cmdPalette.startTyping')
                    : t('cmdPalette.noTab', { tab: activeTabLabel })}
              </span>
              {query && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setQuery('')
                    inputRef.current?.focus()
                  }}
                >
                  {t('cmdPalette.clearSearch')}
                </Button>
              )}
            </div>
          ) : (
            <CommandPaletteResults
              results={results}
              selectedIndex={selectedIndex}
              onSelect={onSelect}
              onHover={setSelectedIndex}
              t={t}
            />
          )}
        </div>
        <CommandPaletteFooter
          selected={selected}
          resultCount={results.length}
          onOpen={() => selected && onSelect(selected)}
          onSwitchScope={switchScope}
          t={t}
        />
      </DialogContent>
    </Dialog>
  )
}
