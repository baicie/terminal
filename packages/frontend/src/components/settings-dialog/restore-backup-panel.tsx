/**
 * RC TASK 04 — the restore a user can actually reach.
 *
 * `RESTORE_FROM_USER_BACKUP` stayed NOT_RUN because the restore existed only as a command
 * with no caller. An integration-tested restore nobody can invoke is not a restore a user
 * has.
 *
 * The flow is list → inspect → read what it replaces → confirm → apply. Each step shows the
 * fact the next decision depends on; the confirmation names the file and the counts rather
 * than saying "are you sure?", because a dialog that only asks for assent teaches people to
 * click it.
 */

import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DatabaseBackup,
  HardDriveDownload,
  Loader2,
  RotateCcw,
} from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/sonner'
import { forgetCachedConnection } from '@/service/database'

import {
  BackupEntryList,
  formatBackupDate as formatDate,
  type BackupEntry,
} from './backup-entry-list'
import {
  RestoreOutcomeReport,
  type RestoreOutcome,
} from './restore-outcome-report'

interface RestorePreview {
  manifestPath: string
  databasePath: string
  databaseSha256: string
  vaultPath: string | null
  backupAppVersion: string
  backupCreatedAt: number
  tables: number
  rows: number
  preRestoreSnapshot: string
}

type Step = 'idle' | 'previewing' | 'confirming' | 'restoring' | 'done'

export function RestoreBackupPanel() {
  const { t } = useTranslation()
  const [entries, setEntries] = useState<BackupEntry[] | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [preview, setPreview] = useState<RestorePreview | null>(null)
  const [outcome, setOutcome] = useState<RestoreOutcome | null>(null)
  const [step, setStep] = useState<Step>('idle')
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setListError(null)
    try {
      setEntries(await invoke<BackupEntry[]>('user_backup_list'))
    } catch (cause) {
      setListError(String(cause))
      setEntries([])
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const inspect = async (entry: BackupEntry) => {
    setStep('previewing')
    setError(null)
    try {
      // Re-verifies: a backup selected a minute ago can have moved or changed since, and the
      // confirmation must describe the file as it is now.
      setPreview(
        await invoke<RestorePreview>('user_backup_inspect', {
          manifestPath: entry.manifestPath,
        }),
      )
      setStep('confirming')
    } catch (cause) {
      setError(String(cause))
      setStep('idle')
    }
  }

  const apply = async () => {
    if (preview === null) return
    setStep('restoring')
    setError(null)
    try {
      const result = await invoke<RestoreOutcome>('user_backup_restore', {
        manifestPath: preview.manifestPath,
      })
      /*
       * The backend closed the pool this handle belonged to before swapping the file, so
       * drop it and let the next query reopen the live one. **After** the command: a
       * refused restore must not cost the running app its working connection.
       */
      forgetCachedConnection()
      setOutcome(result)
      setStep('done')
      toast.success(t('settings.restoreDone'), {
        description: result.preRestoreSnapshot,
      })
    } catch (cause) {
      // The journal decides what the next launch does, so there is no retry to offer here
      // that would not risk compounding it.
      /*
       * A restore can fail after the backend closed the pool — a failed integrity check
       * or a staging error. The cached handle then belongs to a closed pool, even though
       * no file was swapped. Ask the backend which side of that boundary this attempt
       * reached; only a closed pool justifies dropping the connection.
       */
      try {
        if (await invoke<boolean>('database_pool_is_closed'))
          forgetCachedConnection()
      } catch {
        // The original restore error is the useful one; a failed probe must not replace it.
      }
      setError(String(cause))
      setStep('idle')
    } finally {
      void load()
    }
  }

  const reset = () => {
    setPreview(null)
    setOutcome(null)
    setError(null)
    setStep('idle')
  }

  return (
    <div className="space-y-3">
      <h4 className="text-sm font-medium flex items-center gap-2">
        <RotateCcw className="size-4" />
        {t('settings.restoreBackup')}
      </h4>
      <p className="text-sm text-muted-foreground">
        {t('settings.restoreBackupDesc')}
      </p>

      {listError !== null ? (
        <p
          className="text-xs text-destructive break-all"
          data-testid="restore-list-error"
        >
          {listError}
        </p>
      ) : null}

      <BackupEntryList
        entries={entries}
        busy={step === 'restoring'}
        onInspect={inspect}
      />

      {step === 'previewing' ? (
        <p className="text-xs text-muted-foreground flex items-center gap-2">
          <Loader2 className="size-3 animate-spin" />
          {t('settings.restoreValidating')}
        </p>
      ) : null}

      {step === 'confirming' && preview !== null ? (
        <div
          className="rounded-md border border-destructive/40 p-3 space-y-2"
          data-testid="restore-confirm"
        >
          <p className="text-sm font-medium text-destructive flex items-center gap-2">
            <HardDriveDownload className="size-4" />
            {t('settings.restoreConfirmTitle')}
          </p>
          {/*
            The dialog names the file, the counts and the snapshot. "Are you sure?" with no
            numbers teaches people to click through; a sentence they have to read does not.
          */}
          <p className="text-xs break-all">{preview.databasePath}</p>
          <p className="text-xs text-muted-foreground">
            {formatDate(preview.backupCreatedAt)} · {preview.backupAppVersion} ·{' '}
            {preview.tables} table(s), {preview.rows} row(s)
          </p>
          <p className="text-xs text-muted-foreground break-all">
            {t('settings.restoreReplacesHint')}
          </p>
          <div className="flex gap-2">
            <Button
              variant="destructive"
              size="sm"
              onClick={() => void apply()}
              data-testid="restore-confirm-apply"
            >
              {t('settings.restoreConfirmAction')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={reset}
              data-testid="restore-cancel"
            >
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      ) : null}

      {step === 'restoring' ? (
        <p
          className="text-xs text-muted-foreground flex items-center gap-2"
          data-testid="restore-running"
        >
          <Loader2 className="size-3 animate-spin" />
          {t('settings.restoreRunning')}
        </p>
      ) : null}

      {step === 'done' && outcome !== null ? (
        <RestoreOutcomeReport outcome={outcome} />
      ) : null}

      {error !== null ? (
        <p
          className="text-xs text-destructive break-all"
          data-testid="restore-error"
        >
          {error}
        </p>
      ) : null}

      <Button
        variant="ghost"
        size="sm"
        onClick={() => void load()}
        data-testid="restore-refresh"
      >
        <DatabaseBackup className="size-3 mr-1" />
        {t('settings.restoreRefresh')}
      </Button>
    </div>
  )
}
