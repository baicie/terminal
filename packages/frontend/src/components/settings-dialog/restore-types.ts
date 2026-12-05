export interface RestorePreview {
  manifestPath: string
  databasePath: string
  databaseSha256: string
  vaultPath: string | null
  backupAppVersion: string
  backupCreatedAt: number
  tables: number
  rows: number
  preRestoreSnapshot: string
  externalCredentialRefs: number
  missingExternalCredentialRefs: number
  sourceLocalProfileId: string | null
  currentLocalProfileId: string | null
  credentialsNeedRebind: boolean
}
