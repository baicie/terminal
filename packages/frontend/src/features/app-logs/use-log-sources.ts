import { useMemo, useSyncExternalStore } from 'react'
import { useTransferQueue } from '@/store/transfer-queue'
import {
  subscribeTerminalOutputPanes,
  terminalOutputPanes,
  type TerminalOutputPane,
} from '@/features/terminal/services/terminal-output-panes'
import { appLogBuffer } from './app-log-store'
import type { LogEntry } from './log-entry'
import { transferRecordsToLogEntries } from './transfer-log-source'

export function useAppLogEntries(): readonly LogEntry[] {
  return useSyncExternalStore(
    appLogBuffer.subscribe,
    appLogBuffer.snapshot,
    appLogBuffer.snapshot,
  )
}

export function useTransferLogEntries(): LogEntry[] {
  const transfers = useTransferQueue(state => state.transfers)
  return useMemo(() => transferRecordsToLogEntries(transfers), [transfers])
}

export function useTerminalOutputPanes(): readonly TerminalOutputPane[] {
  return useSyncExternalStore(
    subscribeTerminalOutputPanes,
    terminalOutputPanes,
    terminalOutputPanes,
  )
}
