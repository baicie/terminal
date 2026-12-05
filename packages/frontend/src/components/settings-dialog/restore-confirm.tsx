import { useTranslation } from 'react-i18next'
import { HardDriveDownload, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatBackupDate } from './backup-entry-list'
import type { RestorePreview } from './restore-types'

export function RestoreConfirm({
  preview,
  onApply,
  onCancel,
}: {
  preview: RestorePreview
  onApply: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation()
  return (
    <div
      className="rounded-md border border-destructive/40 p-3 space-y-2"
      data-testid="restore-confirm"
    >
      <p className="text-sm font-medium text-destructive flex items-center gap-2">
        <HardDriveDownload className="size-4" />
        {t('settings.restoreConfirmTitle')}
      </p>
      <p className="text-xs break-all">{preview.databasePath}</p>
      <p className="text-xs text-muted-foreground">
        {formatBackupDate(preview.backupCreatedAt)} · {preview.backupAppVersion}{' '}
        · {preview.tables} table(s), {preview.rows} row(s)
      </p>
      <p className="text-xs text-muted-foreground break-all">
        {t('settings.restoreReplacesHint')}
      </p>
      {preview.externalCredentialRefs > 0 ? (
        <div
          className="rounded border border-warning/40 bg-warning/5 p-2 text-xs space-y-1"
          data-testid="restore-external-credentials"
        >
          <p className="flex items-center gap-1 font-medium">
            <TriangleAlert className="size-3" />
            {t('settings.restoreExternalCredentials', {
              count: preview.externalCredentialRefs,
            })}
          </p>
          <p
            className={
              preview.credentialsNeedRebind
                ? 'text-destructive'
                : 'text-muted-foreground'
            }
          >
            {preview.credentialsNeedRebind
              ? t('settings.restoreCredentialsNeedRebind', {
                  count: preview.missingExternalCredentialRefs,
                })
              : t('settings.restoreCredentialsVerified')}
          </p>
        </div>
      ) : null}
      <div className="flex gap-2">
        <Button
          variant="destructive"
          size="sm"
          onClick={onApply}
          data-testid="restore-confirm-apply"
        >
          {t('settings.restoreConfirmAction')}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={onCancel}
          data-testid="restore-cancel"
        >
          {t('common.cancel')}
        </Button>
      </div>
    </div>
  )
}
