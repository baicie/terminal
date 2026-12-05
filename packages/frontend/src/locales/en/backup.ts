export default {
  // Backup and restore (RC TASK 04). Split out of `settings.ts` when that file
// reached its 300-line limit; merged back in by `index.ts`.
  'settings.restoreMode': 'Restore mode',
  'settings.restoreFromServer': 'Restore from Server',
  'settings.restoreSuccess': 'Restore successful',
  'settings.restoreFailed': 'Restore failed',
  'settings.restoreBackup': 'Restore from Backup',
  'settings.restoreBackupDesc':
    'Replace the current data with a backup you took earlier. The data you have now is kept beside it.',
  'settings.restoreListLoading': 'Reading backups…',
  'settings.restoreListEmpty': 'No backups yet. Take one above before you need it.',
  'settings.restoreAction': 'Restore',
  'settings.restoreValidating': 'Checking the backup…',
  'settings.restoreConfirmTitle': 'This replaces your current data',
  'settings.restoreReplacesHint':
    'A copy of the current database and vault is saved first, so this can be undone by restoring it.',
  'settings.restoreExternalCredentials':
    'This backup points at {{count}} system credential reference(s) that are not stored in the backup.',
  'settings.restoreCredentialsVerified':
    'The referenced system entries were found on this device with the same profile and generation.',
  'settings.restoreCredentialsNeedRebind':
    '{{count}} referenced system credential(s) are missing, belong to another device profile, or could not be verified. Restore the database if needed, then rebind those hosts or keys before connecting.',
  'settings.restoreConfirmAction': 'Replace my data',
  'settings.restoreRunning': 'Restoring…',
  'settings.restoreDone': 'Restore complete',
  'settings.restoreKeptPrevious': 'Previous data kept at',
  'settings.restoreRestartHint': 'Restart the app to finish.',
  'settings.restoreRefresh': 'Refresh',
  'settings.backupNow': 'Full Backup',
  'settings.backupNowDesc':
    'Copy the database (hosts, snippets, settings, layout) and the vault beside it. This is the copy that can restore a profile; the JSON export below cannot carry a credential.',
  'settings.backupNowAction': 'Back Up Now',
  'settings.backupNowRunning': 'Backing up…',
  'settings.backupNowDone': 'Backup complete',
  'settings.backupNowFailed': 'Backup failed',
}
