import type { Tab } from '@/types'
import { Columns2, Rows2 } from 'lucide-react'

/**
 * The split indicator inside a tab.
 *
 * Moved out of `tabs.tsx` with the tab item that renders it: the icon belongs to one
 * tab's face, not to the strip's ordering logic.
 */
export function SplitStatus({ tab }: { tab: Tab }) {
  if (!tab.splitId || !tab.splitMode || tab.splitMode === 'none') return null
  const Icon = tab.splitMode === 'horizontal' ? Columns2 : Rows2
  return <Icon aria-hidden="true" className="shrink-0 text-muted-foreground" />
}
