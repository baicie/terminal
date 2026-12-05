export default {
  'settings.credentialStorage': 'Credential storage',
  'settings.credentialStorageDesc':
    'This device can use the operating system credential store in addition to the vault.',
  'settings.credentialProviderKeychain': 'macOS Keychain',
  'settings.credentialProviderWindows': 'Windows Credential Manager',
  'settings.credentialProviderSecretService': 'Secret Service',
  'settings.credentialProviderVault': 'Vault',
  'settings.credentialProviderAvailable': 'Available',
  'settings.credentialProviderLocked': 'Locked',
  'settings.credentialProviderDenied': 'Access denied',
  'settings.credentialProviderUnavailable': 'Unavailable',
  'settings.credentialProviderUnsupported': 'Not supported',
  'settings.credentialMigrationAction': 'Move model keys to this device',
  'settings.credentialMigrationTitle': 'Move model API keys?',
  'settings.credentialMigrationDescription':
    '{{count}} model API key(s) will move from the vault to {{provider}}. Each key is read back before the vault copy is removed.',
  'settings.credentialMigrationConfirm': 'Move keys',
  'settings.credentialMigrationSuccess': 'Moved {{count}} model key(s).',
  'settings.credentialMigrationPartial':
    'Moved {{migrated}} key(s); {{failed}} failed. Retry to resume.',
  'settings.credentialRebindToDevice': 'Move to this device',
  'settings.credentialRebindToVault': 'Move back to Vault',
  'settings.credentialRebindTitle': 'Move stored credential?',
  'settings.credentialRebindDescription':
    'The credential will be read back from its current store, written to {{provider}}, and only then removed from the old store.',
  'settings.credentialRebindConfirm': 'Move credential',
  'settings.credentialRebindSuccess': 'Credential moved to {{provider}}.',
  'settings.credentialRebindFailure': 'The credential could not be moved.',
  'settings.credentialRebindConflict':
    'The credential changed during migration. Nothing was moved.',
  'settings.credentialRebindRetry':
    'The migration journal was kept so a retry can resume.',
}
