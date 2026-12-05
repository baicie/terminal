/**
 * DDQ15 — the user-facing "back up now" control.
 *
 * ## What the audit found
 *
 * "没有用户可触发的「立即备份」命令或 UI" — the snapshot machinery runs only when a
 * migration is pending, so a stable build never produces a new backup and the seven-day
 * trial would begin with no copy at all. The export button above this panel writes JSON,
 * which is **not** a backup: it drops credential references it cannot parse and does not
 * carry the vault.
 *
 * ## Why the two buttons are worded differently and say what they produce
 *
 * A JSON export and a database+vault backup restore different things. A user who exports
 * JSON expecting a backup gets one that cannot restore a credential; a user who copies
 * files expecting portability gets one locked to this profile's vault password. The
 * descriptions say which is which rather than leaving the user to find out during a
 * restore.
 *
 * ## Why the result reports the path
 *
 * A backup the user cannot find is not a backup. The toast and the inline line both name
 * the directory the app wrote to, and whether the vault was included — the audit's
 * "备份含 DB 不含 vault.json" failure is invisible unless the report says so.
 */

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DatabaseBackup, Loader2 } from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/sonner'

interface UserBackupReport {
  databasePath: string
  vaultPath: string | null
  tables: number
  rows: number
  vaultCopied: boolean
  externalCredentialRefs?: number
}

function describeResult(report: UserBackupReport): string {
  const rows = `${report.tables} table(s), ${report.rows} row(s)`
  const scope = report.vaultCopied
    ? `${report.databasePath} + vault · ${rows}`
    : `${report.databasePath} · ${rows} · no vault on this profile`
  const external = report.externalCredentialRefs ?? 0
  return external > 0
    ? `${scope} · ${external} system credential reference(s) not included`
    : scope
}

export function BackupNowPanel() {
  const { t } = useTranslation()
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<UserBackupReport | null>(null)
  const [error, setError] = useState<string | null>(null)

  const handleBackup = async () => {
    setRunning(true)
    setError(null)
    try {
      const report = await invoke<UserBackupReport>('backup_database_now')
      setResult(report)
      toast.success(t('settings.backupNowDone'), {
        description: describeResult(report),
      })
    } catch (cause) {
      // Shown inline as well as in a toast: the message names the reason the snapshot
      // could not be taken, and a toast disappears before it can be read.
      const message = String(cause)
      setError(message)
      toast.error(t('settings.backupNowFailed'), { description: message })
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="space-y-3">
      <h4 className="text-sm font-medium flex items-center gap-2">
        <DatabaseBackup className="size-4" />
        {t('settings.backupNow')}
      </h4>
      <p className="text-sm text-muted-foreground">
        {t('settings.backupNowDesc')}
      </p>
      <Button
        variant="outline"
        onClick={() => void handleBackup()}
        disabled={running}
        data-testid="backup-now"
        className="w-full"
      >
        {running ? (
          <>
            <Loader2 className="size-4 mr-2 animate-spin" />
            {t('settings.backupNowRunning')}
          </>
        ) : (
          <>
            <DatabaseBackup className="size-4 mr-2" />
            {t('settings.backupNowAction')}
          </>
        )}
      </Button>
      {result !== null ? (
        <p
          className="text-xs text-muted-foreground font-mono break-all"
          data-testid="backup-now-result"
        >
          {describeResult(result)}
        </p>
      ) : null}
      {error !== null ? (
        <p className="text-xs text-destructive break-all" data-testid="backup-now-error">
          {error}
        </p>
      ) : null}
    </div>
  )
}
