export default {
  // Sauvegarde et restauration (RC TASK 04). Extrait de `settings.ts` quand ce
// fichier a atteint sa limite de 300 lignes ; fusionné par `index.ts`.
  'settings.restoreMode': 'Mode de restauration',
  'settings.restoreFromServer': 'Restaurer depuis le serveur',
  'settings.restoreSuccess': 'Restauration réussie',
  'settings.restoreFailed': 'Échec de la restauration',
  'settings.restoreBackup': 'Restaurer depuis une sauvegarde',
  'settings.restoreBackupDesc':
    "Remplace les données actuelles par une sauvegarde prise plus tôt. Les données actuelles sont conservées à côté.",
  'settings.restoreListLoading': 'Lecture des sauvegardes…',
  'settings.restoreListEmpty': "Aucune sauvegarde. Prenez-en une ci-dessus avant d'en avoir besoin.",
  'settings.restoreAction': 'Restaurer',
  'settings.restoreValidating': 'Vérification de la sauvegarde…',
  'settings.restoreConfirmTitle': 'Ceci remplace vos données actuelles',
  'settings.restoreReplacesHint':
    'Une copie de la base et du coffre actuels est enregistrée d’abord ; la restaurer annule cette opération.',
  'settings.restoreExternalCredentials':
    'Cette sauvegarde référence {{count}} identifiant(s) système qui ne sont pas stockés dans la sauvegarde.',
  'settings.restoreCredentialsVerified':
    'Les entrées système référencées ont été trouvées sur cet appareil avec le même profil et la même génération.',
  'settings.restoreCredentialsNeedRebind':
    '{{count}} identifiant(s) système référencé(s) manquent, appartiennent à un autre profil ou n’ont pas pu être vérifiés. La base peut être restaurée, mais ces hôtes ou clés doivent être re-liés avant la connexion.',
  'settings.restoreConfirmAction': 'Remplacer mes données',
  'settings.restoreRunning': 'Restauration…',
  'settings.restoreDone': 'Restauration terminée',
  'settings.restoreKeptPrevious': 'Données précédentes conservées dans',
  'settings.restoreRestartHint': "Redémarrez l'application pour terminer.",
  'settings.restoreRefresh': 'Actualiser',
  'settings.backupNow': 'Sauvegarde complète',
  'settings.backupNowDesc':
    "Copie la base (hôtes, extraits, réglages, disposition) et le coffre à côté. C'est la copie qui restaure un profil ; l'export JSON ci-dessous ne peut pas transporter un identifiant.",
  'settings.backupNowAction': 'Sauvegarder maintenant',
  'settings.backupNowRunning': 'Sauvegarde…',
  'settings.backupNowDone': 'Sauvegarde terminée',
  'settings.backupNowFailed': 'Échec de la sauvegarde',
}
