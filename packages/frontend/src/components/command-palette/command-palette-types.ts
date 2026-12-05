import type { ReactNode } from 'react'

export type PaletteTab =
  | 'all'
  | 'hosts'
  | 'snippets'
  | 'history'
  | 'actions'
  | 'sftp'
  | 'workspaces'
  | 'tabs'
  | 'settings'
export type ResultType =
  | 'host'
  | 'snippet'
  | 'history'
  | 'action'
  | 'sftp'
  | 'workspace'
  | 'closed-tab'
  | 'open-tab'
  | 'settings'

export interface SearchResult {
  id: string
  type: ResultType
  title: string
  description?: string
  hint?: string
  icon: ReactNode
  data: unknown
  score?: number
  /** Present when the action exists but cannot run in the current state. */
  disabled?: boolean
  disabledReason?: string
}

export interface CommandPaletteProps {
  open: boolean
  onClose: () => void
}

export interface PaletteTabItem {
  key: PaletteTab
  label: string
  icon: ReactNode
}
