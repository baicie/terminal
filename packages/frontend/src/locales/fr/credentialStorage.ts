export default {
  'settings.credentialStorage': 'Stockage des identifiants',
  'settings.credentialStorageDesc':
    "Cet appareil peut utiliser le stockage d'identifiants du système en plus du coffre.",
  'settings.credentialProviderKeychain': 'Trousseau macOS',
  'settings.credentialProviderWindows': 'Gestionnaire d’identifiants Windows',
  'settings.credentialProviderSecretService': 'Secret Service',
  'settings.credentialProviderVault': 'Coffre',
  'settings.credentialProviderAvailable': 'Disponible',
  'settings.credentialProviderLocked': 'Verrouillé',
  'settings.credentialProviderDenied': 'Accès refusé',
  'settings.credentialProviderUnavailable': 'Indisponible',
  'settings.credentialProviderUnsupported': 'Non pris en charge',
  'settings.credentialMigrationAction':
    'Déplacer les clés de modèle vers cet appareil',
  'settings.credentialMigrationTitle': 'Déplacer les clés API de modèle ?',
  'settings.credentialMigrationDescription':
    '{{count}} clé(s) API de modèle seront déplacées du coffre vers {{provider}}. Chaque clé est relue avant la suppression de la copie du coffre.',
  'settings.credentialMigrationConfirm': 'Déplacer les clés',
  'settings.credentialMigrationSuccess':
    '{{count}} clé(s) de modèle déplacée(s).',
  'settings.credentialMigrationPartial':
    '{{migrated}} déplacée(s) ; {{failed}} échec(s). Réessayez pour reprendre.',
  'settings.credentialRebindToDevice': 'Déplacer vers cet appareil',
  'settings.credentialRebindToVault': 'Remettre dans le coffre',
  'settings.credentialRebindTitle': 'Déplacer le justificatif stocké ?',
  'settings.credentialRebindDescription':
    'Le justificatif sera relu depuis son stockage actuel, écrit dans {{provider}}, puis supprimé de l’ancien stockage.',
  'settings.credentialRebindConfirm': 'Déplacer le justificatif',
  'settings.credentialRebindSuccess': 'Justificatif déplacé vers {{provider}}.',
  'settings.credentialRebindFailure': 'Le justificatif n’a pas pu être déplacé.',
  'settings.credentialRebindConflict':
    'Le justificatif a changé pendant la migration. Rien n’a été déplacé.',
  'settings.credentialRebindRetry':
    'Le journal de migration est conservé pour reprendre la tentative.',
}
