import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { logEntryKey, type LogEntry } from '@/features/app-logs/log-entry'
import { useTerminalOutputPanes } from '@/features/app-logs/use-log-sources'
import type { TerminalOutputPane } from '@/features/terminal/services/terminal-output-panes'
import { useAppStore } from '@/store/app'
import { LogDetailDialog } from './log-detail-dialog'
import { LogExportButton } from './log-export-button'
import {
  lastSessionLineIndex,
  useSessionLogEntries,
} from './use-session-log-entries'
import { VirtualLogList } from './virtual-log-list'

interface SessionTarget {
  tabId: string
  generation: number
}

export function SessionLogsPanel() {
  const { t } = useTranslation()
  const panes = useTerminalOutputPanes()
  const tabs = useAppStore(state => state.tabs)
  const availablePanes = panes
  const [selectedTabId, setSelectedTabId] = useState('')
  const [target, setTarget] = useState<SessionTarget | null>(null)
  const [follow, setFollow] = useState(true)
  const [pausedCount, setPausedCount] = useState(0)
  const [selectedEntry, setSelectedEntry] = useState<LogEntry | null>(null)
  const previousLastIndex = useRef<number | null>(null)

  const activePane = target
    ? availablePanes.find(
        pane =>
          pane.tabId === target.tabId && pane.generation === target.generation,
      )
    : undefined
  const entries = useSessionLogEntries(activePane ?? null)
  const selectedPane = availablePanes.find(pane => pane.tabId === selectedTabId)

  useEffect(() => {
    if (target && !activePane) {
      setTarget(null)
      setPausedCount(0)
      setFollow(true)
      setSelectedEntry(null)
    }
  }, [target, activePane])
  useEffect(() => {
    if (
      selectedTabId &&
      !availablePanes.some(pane => pane.tabId === selectedTabId)
    ) {
      setSelectedTabId('')
    }
  }, [availablePanes, selectedTabId])

  useEffect(() => {
    const current = lastSessionLineIndex(entries)
    if (current === null) {
      previousLastIndex.current = null
      return
    }
    const previous = previousLastIndex.current
    previousLastIndex.current = current
    if (previous === null || current <= previous) return
    if (!follow) setPausedCount(count => count + current - previous)
  }, [entries, follow])
  const labelFor = (pane: TerminalOutputPane): string => {
    const tab = tabs.find(item => item.id === pane.tabId)
    const name =
      tab?.title?.trim() || tab?.label || tab?.hostId || pane.tabId.slice(-6)
    return `${name} · ${pane.sessionId?.slice(0, 8) ?? t('logs.sessionNotConnected')}`
  }

  const choosePane = (tabId: string) => {
    setSelectedTabId(tabId)
    setTarget(null)
    setPausedCount(0)
    setFollow(true)
    setSelectedEntry(null)
  }

  const start = () => {
    if (!selectedPane) return
    setTarget({
      tabId: selectedPane.tabId,
      generation: selectedPane.generation,
    })
    setPausedCount(0)
    setFollow(true)
    setSelectedEntry(null)
  }

  const stop = () => {
    setTarget(null)
    setPausedCount(0)
    setFollow(true)
    setSelectedEntry(null)
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex min-w-64 flex-1 flex-col gap-1.5">
            <Label htmlFor="session-pane-select">{t('logs.sessionPane')}</Label>
            <Select
              value={selectedTabId}
              onValueChange={choosePane}
              disabled={availablePanes.length === 0}
            >
              <SelectTrigger id="session-pane-select" className="w-full">
                <SelectValue placeholder={t('logs.sessionSelect')} />
              </SelectTrigger>
              <SelectContent>
                {availablePanes.map(pane => (
                  <SelectItem key={pane.tabId} value={pane.tabId}>
                    {labelFor(pane)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {activePane ? (
            <div className="flex items-center gap-2">
              <LogExportButton
                entries={entries}
                scopeLabel={t('logs.sourceSession')}
                requireExplicitSelection
              />
              <Button variant="outline" onClick={stop}>
                {t('logs.sessionStop')}
              </Button>
            </div>
          ) : (
            <Button onClick={start} disabled={!selectedPane}>
              {t('logs.sessionStart')}
            </Button>
          )}
        </div>

        <p className="mt-2 text-xs text-muted-foreground">
          {activePane
            ? t('logs.sessionTarget', { target: labelFor(activePane) })
            : t('logs.sessionGuidance')}
        </p>
        {availablePanes.length === 0 && (
          <p className="mt-1 text-xs text-muted-foreground">
            {t('logs.sessionNoPanes')}
          </p>
        )}
        {activePane && (
          <p className="mt-1 text-xs text-muted-foreground">
            {t('logs.sessionOutputNote')}
          </p>
        )}
      </div>

      {activePane &&
        (entries.length === 0 ? (
          <div className="flex items-center justify-center rounded-lg border h-48 text-muted-foreground">
            {t('logs.sessionNoOutput')}
          </div>
        ) : (
          <VirtualLogList
            key={`${activePane.tabId}:${activePane.generation}`}
            entries={entries}
            follow={follow}
            showFollowControls
            pausedCount={pausedCount}
            onFollowChange={next => {
              setFollow(next)
              if (next) setPausedCount(0)
            }}
            onResumeFollow={() => {
              setFollow(true)
              setPausedCount(0)
            }}
            selectedKey={selectedEntry ? logEntryKey(selectedEntry) : null}
            onSelect={setSelectedEntry}
          />
        ))}
      <LogDetailDialog
        entry={selectedEntry}
        onClose={() => setSelectedEntry(null)}
      />
    </div>
  )
}
