/**
 * RC TASK 04 — the backup list a restore is chosen from.
 *
 * ## Why an unusable backup is listed rather than hidden
 *
 * The backend returns entries whose manifest no longer verifies. Those are the ones a user
 * most needs to know about: they are the copies they are relying on. Filtering them out
 * would leave someone believing they still have a way back. The button is disabled per
 * entry and the reason is rendered beside it, so the row reads as "this copy is not usable
 * and here is why" rather than disappearing.
 *
 * ## Why the path is the heading
 *
 * A user picks a backup by recognising where it came from. The date and counts are the
 * supporting facts; the file name is the identity. Truncating it with `title` keeps the row
 * readable when the profile path is long.
 */

import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

export interface BackupEntry {
  manifestPath: string
  databasePath: string
  createdAt: number
  appVersion: string
  tables: number
  rows: number
  hasVault: boolean
  problem: string
}

export function formatBackupDate(epochMs: number): string {
  // A malformed manifest has no date. `—` is the honest rendering of "not known", and it
  // is visibly different from a real timestamp at any zoom level.
  if (epochMs === 0) return '—'
  return new Date(epochMs).toLocaleString()
}

export function BackupEntryList({
  entries,
  busy,
  onInspect,
}: {
  entries: BackupEntry[] | null
  busy: boolean
  onInspect: (entry: BackupEntry) => void
}) {
  const { t } = useTranslation()

  if (entries === null) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="restore-list-loading">
        {t('settings.restoreListLoading')}
      </p>
    )
  }
  if (entries.length === 0) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="restore-list-empty">
        {t('settings.restoreListEmpty')}
      </p>
    )
  }
  return (
    <ul className="space-y-2" data-testid="restore-list">
      {entries.map(entry => (
        <li
          key={entry.manifestPath}
          className="flex items-start justify-between gap-3 rounded-md border p-2"
          data-testid="restore-entry"
        >
          <div className="min-w-0 flex-1">
            <p
              className="text-xs font-mono truncate"
              title={entry.databasePath || entry.manifestPath}
            >
              {entry.databasePath || entry.manifestPath}
            </p>
            <p className="text-xs text-muted-foreground">
              {formatBackupDate(entry.createdAt)} · {entry.appVersion} · {entry.tables} table(s),{' '}
              {entry.rows} row(s)
              {entry.hasVault ? ' · + vault' : ''}
            </p>
            {entry.problem !== '' ? (
              <p className="text-xs text-destructive flex items-start gap-1 mt-1">
                <AlertTriangle className="size-3 mt-0.5 shrink-0" />
                <span className="break-all">{entry.problem}</span>
              </p>
            ) : null}
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={entry.problem !== '' || busy}
            onClick={() => onInspect(entry)}
            data-testid="restore-entry-action"
          >
            {t('settings.restoreAction')}
          </Button>
        </li>
      ))}
    </ul>
  )
}
