export default {
  // Settings
  'settings.settings': 'Settings',
  'settings.title': 'Settings',
  'settings.description': 'Configure your terminal application preferences',
  'settings.appearance': 'Appearance',
  'settings.terminal': 'Terminal',
  'settings.shortcutsTab': 'Shortcuts',
  'settings.general': 'General',
  'settings.connection': 'Connection',
  'settings.storage': 'Storage',
  'settings.team': 'Team',
  'settings.data': 'Data',
  'settings.sync': 'Sync',
  'settings.light': 'Light',
  'settings.dark': 'Dark',
  'settings.system': 'System',
  'settings.english': 'English',
  'settings.chinese': '中文',
  'settings.french': 'Français',
  'settings.blockCursor': 'Block',
  'settings.underlineCursor': 'Underline',
  'settings.barCursor': 'Bar',
  'settings.exportData': 'Export Data',
  'settings.exportDesc':
    'Export all hosts, groups, snippets and settings to a JSON file for backup or sync.',
  'settings.exportJson': 'Export to JSON File',
  'settings.importData': 'Import Data',
  'settings.importDesc':
    'Select a previously exported JSON file to import data.',
  'settings.selectImportFile': 'Select Import File',
  'settings.importPreview': 'Import Preview:',
  'settings.importConflicts':
    '{{count}} item(s) use an existing ID with a different target. Replacing will drop the local credential reference and require rebinding.',
  'settings.importConflictAcknowledge':
    'I understand these local credentials will no longer be used by the imported rows.',
  'settings.hosts': '{{count}} host(s)',
  'settings.groups': '{{count}} group(s)',
  'settings.snippets': '{{count}} snippet(s)',
  'settings.snippetPackages': '{{count}} snippet package(s)',
  'settings.importMode': 'Import Mode',
  'settings.merge': 'Merge',
  'settings.mergeDesc': 'New items will be added, existing items will be kept.',
  'settings.replace': 'Replace',
  'settings.replaceDesc':
    'Existing items with the same ID will be overwritten.',
  'settings.importing': 'Importing...',
  'settings.importSuccess': 'Import successful!',
  'settings.importPreservedReferences':
    '{{count}} local credential reference(s) were kept because the host target did not change.',
  'settings.importClearedReferences':
    '{{count}} local credential reference(s) were explicitly unbound because the target changed; those hosts must be rebound.',
  'settings.importReboundCredentials':
    '{{count}} credential(s) were explicitly bound to this device.',
  'settings.securityWarning':
    'The exported file contains no passwords or private keys. Each host keeps only a description of which credentials it had, so a restore on another device asks you to set them again.',
  'settings.importSecretsTitle': 'This backup contains plaintext credentials',
  'settings.importSecretsDesc':
    'A backup made by an older version stores passwords and private keys in the file itself. Choose what happens to them.',
  'settings.importSecretsNone': 'This file contains no plaintext credentials.',
  'settings.importSecretsCounts':
    '{{hostPasswords}} host password(s), {{hostPrivateKeys}} host private key(s), {{sshKeyPrivateKeys}} key private key(s), {{sshKeyPassphrases}} key passphrase(s).',
  'settings.importSecretsMigrate': 'Move them into the vault',
  'settings.importSecretsMigrateDesc':
    'Writes each value to this device\'s vault, reads it back, then imports only a reference. The vault must be unlocked.',
  'settings.importSecretsDiscard': 'Import without the credentials',
  'settings.importSecretsDiscardDesc':
    'Imports hosts and keys as metadata only. Each one needs its password or key set again before it can connect.',
  'settings.importSecretsCancel': 'Do not import',
  'settings.importNeedsRebind': '{{count}} item(s) imported without credentials',
  'settings.importNeedsRebindDesc':
    'These need a password or key set again before they can connect:',

  'settings.migrationTitle': 'Stored credentials in plaintext',
  'settings.migrationDesc':
    'Hosts and keys saved by an older version may still hold their password or private key in the local database. Moving them into the vault clears those columns.',
  'settings.migrationChecking': 'Checking the database...',
  'settings.migrationWarning':
    'A backup of the database is taken first. Clearing a column does not rewrite an old WAL or an existing export file, so keep those secure as well.',
  'settings.migrationRun': 'Move plaintext credentials into the vault',
  'settings.migrationCounts':
    'Moved {{hosts}} host(s) and {{keys}} key(s); {{failed}} failed.',
  'settings.migrationSnapshot': 'Database backup: {{path}}',
  'settings.migrationVerified':
    'Verified: no plaintext column remains and every reference resolves in the vault.',
  'settings.migrationVerifyFailed':
    'Verification found {{count}} problem(s) — some rows may still need attention.',
  'settings.migrationSucceeded': 'Credentials moved into the vault.',
  'settings.migrationPartial': '{{failed}} row(s) could not be migrated and kept their plaintext.',
  'settings.migrationVaultUnavailable':
    'The vault is not available. Create or unlock it, then run this again.',

  // Appearance
  'settings.theme': 'Theme',
  'settings.language': 'Language',

  // Terminal
  'settings.font': 'Font',
  'settings.fontSize': 'Font Size',
  'settings.fontFamily': 'Font Family',
  'settings.cursor': 'Cursor',
  'settings.cursorStyle': 'Cursor Style',
  'settings.cursorBlink': 'Cursor Blink',
  'settings.cursorBlinkDesc': 'Enable blinking cursor animation',
  'settings.scrollback': 'Scrollback',
  'settings.scrollbackLines': 'Scrollback Lines',
  'settings.scrollbackDesc': 'Number of lines to keep in scrollback buffer',
  'settings.terminalTheme': 'Terminal Theme',
  'settings.terminalThemeDesc': 'Choose a color theme for the terminal',

  // Connection
  'settings.selection': 'Selection & Clipboard',
  'settings.copyOnSelect': 'Copy on Select',
  'settings.copyOnSelectDesc': 'Automatically copy selection to clipboard',
  'settings.pasteOnMiddleClick': 'Paste on Middle Click',
  'settings.pasteOnMiddleClickDesc':
    'Paste clipboard content on middle mouse button click',
  'settings.reconnect': 'Automatic Reconnect',
  'settings.reconnectDesc':
    'How a dropped SSH session retries. Leave a field empty to use the default.',
  'settings.reconnectReset': 'Reset to default',
  'settings.reconnectMaxAttempts': 'Attempts',
  'settings.reconnectMaxAttemptsDesc':
    'How many times to retry before giving up. Default {{count}}.',
  'settings.reconnectBaseDelayMs': 'First Retry Delay (ms)',
  'settings.reconnectBaseDelayMsDesc':
    'Wait before the first retry; each later attempt doubles it. Default {{count}} ms.',
  'settings.advanced': 'Advanced',
  'settings.allowProposedApi': 'Allow Proposed API',
  'settings.allowProposedApiDesc':
    'Enable xterm.js proposed API features for advanced functionality',

  // Storage
  'settings.storageMode': 'Storage Mode',
  'settings.storageModeDesc':
    'Choose how your data is stored. Local mode keeps everything on this device. Service mode enables syncing across devices via a remote server.',
  'settings.local': 'Local',
  'settings.localDesc': 'SQLite on this device',
  'settings.service': 'Service',
  'settings.serviceDesc': 'Sync via remote server',
  'settings.syncService': 'Sync Service',
  'settings.syncServiceDesc':
    'Configure a remote service to sync your data across devices. Credentials are stored locally.',
  'settings.serviceType': 'Service Type',
  'settings.endpoint': 'Endpoint URL',
  'settings.username': 'Username',
  'settings.password': 'Password',
  'settings.bucket': 'Bucket Name',
  'settings.testing': 'Testing...',
  'settings.connected': 'Connected',
  'settings.failed': 'Failed',
  'settings.testConnection': 'Test Connection',
  'settings.syncNow': 'Sync Now',
  'settings.syncing': 'Syncing...',
  'settings.lastSync': 'Last sync',
  'settings.never': 'Never',
  'settings.previewChanges': 'Preview changes',
  'settings.refreshPreview': 'Refresh preview',
  'settings.conflictDetails': 'Conflict details',
  'settings.restoring': 'Restoring...',
  'settings.noBackupFound': 'No backup found',
  'settings.noBackupFoundDesc':
    'There is no backup data on the server to restore from',
  'settings.syncSuccess': 'Sync successful',
  'settings.syncFailed': 'Sync failed',
  'settings.serviceModeEnabled': 'Service mode enabled',
  'settings.serviceModeEnabledDesc':
    'Your data will sync with the configured storage service. Click "Test Connection" first to verify the service is reachable.',
  'settings.connectionServiceNotReachable':
    'The service responded but is not healthy',
  'settings.connectionUploadFailed': 'Failed to upload data to server',
  'settings.connectionNoBackupFound':
    'There is no backup data on the server to restore from',

  // Team
  'settings.teamCollaboration': 'Team Collaboration',
  'settings.teamCollaborationDesc':
    'Enable team features to share hosts and snippets with your team members.',
  'settings.teamEnabled': 'Team mode enabled',
  'settings.teamEnabledDesc':
    'Teams navigation is visible in the sidebar. Manage your teams from the Teams view.',
  'settings.teamDisabled': 'Team mode disabled',
  'settings.teamDisabledDesc':
    'Enable team mode to collaborate with team members.',
  'settings.openTeams': 'Open Teams View',
  'settings.enableTeam': 'Enable Team Mode',
  'settings.serverConfig': 'Server Configuration',
  'settings.serverConfigDesc':
    'Configure a self-hosted team server for cloud sync. Leave empty for local-only mode.',
  'settings.mode': 'Mode',
  'settings.cloud': 'Cloud',
  'settings.cloudModeDesc': 'Sync via server',
  'settings.localModeDesc': 'Export/Import JSON files',
  'settings.serverEndpoint': 'Server Endpoint',
  'settings.serverEndpointDesc': 'The URL of your self-hosted team server',
  'settings.apiToken': 'API Token',
  'settings.enterApiToken': 'Enter your API token',
  'settings.showApiToken': 'Show API token',
  'settings.hideApiToken': 'Hide API token',
  'settings.apiTokenDesc':
    'Get your API token from the server admin or create one in your account settings',
  'settings.autoSync': 'Auto Sync',
  'settings.autoSyncDesc': 'Automatically sync data with server',
  'settings.syncInterval': 'Sync Interval',
  'settings.seconds15': '15 seconds',
  'settings.seconds30': '30 seconds',
  'settings.minute1': '1 minute',
  'settings.minutes5': '5 minutes',
  'settings.minutes10': '10 minutes',
  'settings.saveConfig': 'Save Configuration',
  'settings.enterEndpoint': 'Please enter server endpoint',
  'settings.enterEndpointTeam': 'Please enter the server endpoint',
  'settings.connectionSuccess': 'Connection successful!',
  'settings.connectionFailed': 'Connection failed',
  'settings.teamSettingsSaved': 'Team settings saved',

  // Actions
  'settings.import': 'Import',
  'settings.exporting': 'Exporting...',
  'settings.tryAgain': 'Try Again',
  'settings.saved': 'Settings saved',
  'settings.saveFailed': 'Failed to save settings',

  // Cross-cutting settings copy (i18n sweep, 2026-11-07)
  'settings.localExportImport': 'Local Export / Import',
  'settings.exportImportDesc': 'Export or import your data as a JSON file. This works independently of team mode.',
  'settings.importFromFileDesc': 'Import data from a JSON export file. Supports both full exports and team packages.',
  'settings.cursorBlock': 'Block',
  'settings.cursorUnderline': 'Underline',
  'settings.cursorBar': 'Bar',
  'settings.region': 'Region',
  'settings.clickToApply': 'Click to apply',
  'settings.teamModeEnabled': 'Team mode enabled',
  'settings.teamModeDisabled': 'Team mode disabled',
  'settings.updates': 'Updates',
  'settings.currentVersionReading': 'Current version: reading…',
  'settings.currentVersion': 'Current version',
  'settings.versionNotReported': 'not reported by this runtime',
  'settings.updateDesktopOnly': 'Update checks need the desktop app.',
  'settings.updateDesktopOnlyHint': 'This window runs without the updater plugin.',
  'settings.updateLatest': 'You are on the latest version.',
  'settings.updateLatestVersion': 'You are on the latest version ({{version}}).',
  'settings.updateAvailable': 'Version {{version}} is available.',
  'settings.updateInstallBlocked': 'Installing from this screen stays blocked on purpose: the updater public key compiled into this build is a placeholder, so a downloaded package could not be verified. Download the release and install it over this build.',
  'settings.updateNoSigning': 'This build ships without Apple or Windows code signing. A check only reads the release manifest; the install path verifies the updater signature and fails closed while the public key is still a placeholder.',
  'settings.updateFailed': 'The update check failed.',
  'settings.updateOffline': 'This device is offline.',
  'settings.updateOfflineHint': 'No update check can reach the release server without a network connection. Reconnect and check again.',
  'settings.updateTimeout': 'The release server did not answer in time.',
  'settings.updateTimeoutHint': 'The request timed out. The endpoint may be slow or blocked; try again in a moment.',
  'settings.updateUnreachable': 'The release server is unreachable.',
  'settings.updateUnreachableHint': 'The endpoint answered with an error or without a usable release manifest. Nothing was downloaded.',
  'settings.updateUnconfigured': 'Update checks are not configured in this build.',
  'settings.updateUnconfiguredHint': 'Either no update endpoint is enabled or the updater public key is still a placeholder, so this build refuses to trust a manifest.',
  'settings.updateSignature': 'The update failed signature verification and was rejected.',
  'settings.updateSignatureHint': 'The manifest or package did not match the trusted key. The updater fails closed and installs nothing.',
  'settings.sshKeys': '{{count}} SSH key(s)',
  'settings.workspaces': '{{count}} workspace(s)',
  'settings.knownHosts': '{{count}} known host(s)',
  'settings.checking': 'Checking…',
  'settings.checkForUpdates': 'Check for updates',
  'settings.loadFailed': 'Failed to load settings.',
  'settings.saving': 'Saving…',
  'settings.unsavedChanges': 'Unsaved changes',
  'settings.extensions.title': 'Extensions',
  'settings.extensions.description': 'Built-in extensions are off until you turn them on.',
  'settings.extensions.version': 'Version {{version}}',
  'settings.extensions.cleanupFailed':
    'Cleanup did not finish ({{count}} failed). Reload to clear it.',
  'settings.extensions.empty': 'This build includes no extensions.',
  'settings.ai.title': 'AI',
  'settings.ai.description': 'Model profiles that the assistant can use. The API key is stored in the vault, never in this table.',
  'settings.ai.add': 'Add a model profile',
  'settings.ai.empty': 'No model profile yet.',
  'settings.ai.name': 'Name',
  'settings.ai.provider': 'Provider',
  'settings.ai.endpoint': 'Endpoint',
  'settings.ai.modelId': 'Model id',
  'settings.ai.apiKey': 'API key',
  'settings.ai.keyOptional': 'Optional for a local endpoint',
  'settings.ai.keyKeep': 'Leave blank to keep the stored key',
  'settings.ai.keyHint': 'Stored encrypted in the vault. It is never written to the database, logs or errors.',
  'settings.ai.keyStored': 'Key stored',
  'settings.ai.noKey': 'No key stored',
  'settings.ai.keyUnreadable':
    'This build cannot read the stored key reference. Enter the key again or re-bind it on a build that supports its provider.',
  'settings.ai.keyUnreadableHint':
    'Enter a key to replace the unreadable reference',
  'settings.ai.maxTokens': 'Max output tokens',
  'settings.ai.timeout': 'Timeout (ms)',
  'settings.ai.streaming': 'Stream the response',
  'settings.ai.plaintextRefused':
    'Plain HTTP to a remote host is refused: the request would carry your terminal text unencrypted. Use HTTPS, or a local server on this machine.',

}
