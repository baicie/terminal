export default {
  'settings.provider.description':
    'Instances de fournisseur, leur catalogue de modèles et les profils qui les utilisent.',
  'settings.provider.instancesTitle': 'Instances de fournisseur',
  'settings.provider.instancesDescription':
    'Connexions à un fournisseur de modèles. Les clés API restent dans le coffre.',
  'settings.provider.instancesEmpty': 'Aucune instance de fournisseur.',
  'settings.provider.instancesEmptyHint':
    'Ajoutez une instance pour définir un point de terminaison et l’état des identifiants.',
  'settings.provider.addInstance': 'Ajouter un fournisseur',
  'settings.provider.catalogTitle': 'Catalogue de modèles',
  'settings.provider.catalogDescription':
    'Modèles exposés par le fournisseur sélectionné. Les entrées manuelles affichent des capacités inconnues.',
  'settings.provider.capability.title': 'Capacités du modèle',
  'settings.provider.capability.unknown': 'Capacités inconnues',
  'settings.provider.capability.source': 'Source',
  'settings.provider.capability.source.catalog': 'catalogue de modèles',
  'settings.provider.capability.source.user-override': 'surcharge utilisateur',
  'settings.provider.capability.source.unknown': 'inconnue',
  'settings.provider.capability.context': 'Contexte {{tokens}}',
  'settings.provider.capability.observedAt': 'mis à jour {{date}}',
  'settings.provider.catalogNoInstance': 'Sélectionnez une instance',
  'settings.provider.catalogNoInstanceHint':
    'Le catalogue de modèles appartient à une instance de fournisseur.',
  'settings.provider.catalogEmpty': 'Le catalogue de modèles de ce fournisseur est vide.',
  'settings.provider.catalogEmptyHint':
    "Ajoutez un modèle ou saisissez un ID de modèle directement dans un profil.",
  'settings.provider.profilesTitle': 'Profils de modèle',
  'settings.provider.profilesDescription':
    'Les profils associent un fournisseur, un modèle et des paramètres de requête.',
  'settings.provider.profilesEmpty': 'Aucun profil de modèle.',
  'settings.provider.profilesEmptyHint':
    'Ajoutez un profil pour choisir la destination et le mode des requêtes.',
  'settings.provider.profilesNoInstance': 'Ajoutez d’abord un fournisseur',
  'settings.provider.profilesNoInstanceHint':
    'Un profil de modèle nécessite une instance de fournisseur.',
  'settings.provider.loading': 'Chargement des fournisseurs…',
  'settings.provider.loadFailed':
    'Échec du chargement des paramètres du fournisseur.',
  'settings.provider.configured': 'Configuré',
  'settings.provider.missing': 'Manquant',
  'settings.provider.enabled': 'Activé',
  'settings.provider.disabled': 'Désactivé',
  'settings.provider.neverTested': 'Pas encore testé.',
  'settings.provider.instance.newTitle': 'Nouvelle instance de fournisseur',
  'settings.provider.instance.editTitle': 'Modifier l’instance',
  'settings.provider.instance.name': 'Nom',
  'settings.provider.instance.namePlaceholder': 'Mon fournisseur',
  'settings.provider.instance.preset': 'Préréglage',
  'settings.provider.instance.baseUrl': 'URL de base',
  'settings.provider.instance.baseUrlPlaceholder': 'https://api.example.com/v1',
  'settings.provider.instance.authMethod': 'Authentification',
  'settings.provider.instance.auth.none': 'Aucune',
  'settings.provider.instance.auth.api-key': 'Clé API',
  'settings.provider.instance.auth.bearer-token': 'Jeton Bearer',
  'settings.provider.instance.auth.oauth-device': 'OAuth appareil',
  'settings.provider.instance.apiKey': 'Clé API',
  'settings.provider.instance.apiKeyPlaceholder':
    'Saisissez une clé pour l’enregistrer ou la remplacer',
  'settings.provider.instance.apiKeyConfiguredHint':
    'Une clé est enregistrée. Laissez vide pour la conserver ; une nouvelle clé la remplace après enregistrement.',
  'settings.provider.instance.apiKeyMissingHint':
    'Aucune clé enregistrée. La clé est écrite dans le coffre et n’est plus jamais affichée.',
  'settings.provider.instance.clearKey': 'Effacer la clé',
  'settings.provider.instance.clearTitle': 'Effacer la clé API stockée ?',
  'settings.provider.instance.clearDescription':
    'La clé est supprimée du coffre et la référence d’identification du fournisseur est effacée. Les profils de modèle et les autres fournisseurs ne sont pas modifiés.',
  'settings.provider.instance.enabled': 'Activer ce fournisseur',
  'settings.provider.instance.testTitle': 'Tester la connexion',
  'settings.provider.instance.testModel': 'ID du modèle de test',
  'settings.provider.instance.testModelPlaceholder': 'gpt-4o-mini',
  'settings.provider.instance.test': 'Tester la connexion',
  'settings.provider.instance.testing': 'Test en cours…',
  'settings.provider.instance.testRequiresSave':
    'Enregistrez cette instance avant de la tester.',
  'settings.provider.instance.testModelRequired':
    'Saisissez un ID de modèle à tester.',
  'settings.provider.instance.testFailedPublic':
    'Le test de connexion a échoué. La réponse du fournisseur n’est pas affichée.',
  'settings.provider.instance.discover': 'Découvrir les modèles',
  'settings.provider.instance.discovering': 'Découverte…',
  'settings.provider.instance.discovered': '{{count}} modèle(s) enregistré(s)',
  'settings.provider.instance.discoverRequiresSave':
    'Enregistrez ce fournisseur avant de découvrir les modèles.',
  'settings.provider.instance.testLatency': '{{ms}} ms',
  'settings.provider.instance.testAt': 'Dernier test {{date}}',
  'settings.provider.instance.nameRequired':
    'Un fournisseur doit avoir un nom.',
  'settings.provider.instance.endpointInvalid': 'Saisissez une URL valide.',
  'settings.provider.instance.endpointScheme':
    'Utilisez https://, ou http:// uniquement pour un serveur local.',
  'settings.provider.instance.endpointPlaintext':
    'HTTP en clair vers un hôte distant est refusé. Utilisez HTTPS ou une adresse loopback.',
  'settings.provider.instance.deleteTitle':
    'Supprimer l’instance de fournisseur ?',
  'settings.provider.instance.deleteDescription':
    '« {{name}} » et son catalogue seront supprimés. Les profils qui la référencent bloquent la suppression.',
  'settings.provider.instance.deleteInUse':
    'Cette instance est encore utilisée par un profil de modèle. Supprimez ou modifiez ce profil d’abord.',
  'settings.provider.status.unconfigured': 'Non configuré',
  'settings.provider.status.ready': 'Prêt',
  'settings.provider.status.missing-credential': 'Identifiant manquant',
  'settings.provider.status.damaged-credential-ref': 'Identifiant endommagé',
  'settings.provider.status.unsupported-protocol': 'Protocole non pris en charge',
  'settings.provider.status.endpoint-refused': 'Point de terminaison refusé',
  'settings.provider.status.testing': 'Test en cours',
  'settings.provider.status.reachable': 'Joignable',
  'settings.provider.status.unauthorized': 'Non autorisé',
  'settings.provider.status.forbidden': 'Interdit',
  'settings.provider.status.rate-limited': 'Limité',
  'settings.provider.status.offline': 'Hors ligne',
  'settings.provider.status.disabled': 'Désactivé',
  'settings.provider.status.unknown': 'État inconnu',
  'settings.provider.catalog.add': 'Ajouter un modèle',
  'settings.provider.catalog.modelId': 'ID du modèle',
  'settings.provider.catalog.modelIdPlaceholder': 'gpt-4o-mini',
  'settings.provider.catalog.displayName': 'Nom affiché',
  'settings.provider.catalog.displayNamePlaceholder': 'Libellé facultatif',
  'settings.provider.catalog.source': 'Source',
  'settings.provider.catalog.source.manual': 'Manuel',
  'settings.provider.catalog.source.preset': 'Préréglage',
  'settings.provider.catalog.source.discovery': 'Découvert',
  'settings.provider.catalog.source.legacy': 'Hérité',
  'settings.provider.catalog.contextWindow': 'Fenêtre de contexte',
  'settings.provider.catalog.contextWindowPlaceholder': 'Tokens',
  'settings.provider.catalog.maxOutputTokens': 'Tokens de sortie max.',
  'settings.provider.catalog.maxOutputTokensPlaceholder': 'Tokens',
  'settings.provider.catalog.capabilities': 'Capacités',
  'settings.provider.catalog.capability.textInput': 'Entrée texte',
  'settings.provider.catalog.capability.textOutput': 'Sortie texte',
  'settings.provider.catalog.capability.streaming': 'Flux',
  'settings.provider.catalog.capability.reasoning': 'Raisonnement',
  'settings.provider.catalog.capability.toolCalling': 'Appel d’outils',
  'settings.provider.catalog.reasoningEfforts': 'Efforts de raisonnement',
  'settings.provider.catalog.reasoningEffortsHint':
    'Seuls les efforts sélectionnés sont proposés dans les profils.',
  'settings.provider.catalog.modelIdRequired': 'Saisissez un ID de modèle.',
  'settings.provider.catalog.contextInvalid':
    'La fenêtre de contexte doit être un entier positif.',
  'settings.provider.catalog.maxOutputInvalid':
    'La sortie max. doit être un entier positif et ne pas dépasser la fenêtre de contexte.',
  'settings.provider.catalog.deleteTitle': 'Supprimer le modèle ?',
  'settings.provider.catalog.deleteDescription':
    '« {{model}} » sera retiré du catalogue de ce fournisseur.',
  'settings.provider.profile.add': 'Ajouter un profil de modèle',
  'settings.provider.profile.name': 'Nom',
  'settings.provider.profile.namePlaceholder': 'Profil de l’assistant',
  'settings.provider.profile.instance': 'Instance de fournisseur',
  'settings.provider.profile.model': 'Modèle',
  'settings.provider.profile.modelFromCatalog': 'Depuis le catalogue',
  'settings.provider.profile.modelManual': 'ID manuel',
  'settings.provider.profile.selectModel': 'Sélectionner un modèle',
  'settings.provider.profile.noModels':
    'Ce fournisseur n’a pas encore d’entrée de catalogue. Ajoutez-en une ou saisissez un ID manuel.',
  'settings.provider.profile.manualModelIdPlaceholder': 'id-modele',
  'settings.provider.profile.reasoningEffort': 'Effort de raisonnement',
  'settings.provider.profile.reasoningDefault': 'Valeur du fournisseur',
  'settings.provider.profile.reasoningAvailable':
    'Ce modèle déclare prendre en charge le raisonnement.',
  'settings.provider.profile.reasoningUnsupported':
    'Ce modèle ne déclare pas le raisonnement.',
  'settings.provider.profile.reasoningUnknown':
    'Les capacités d’un ID manuel sont inconnues ; l’effort de raisonnement est désactivé.',
  'settings.provider.profile.temperature': 'Température',
  'settings.provider.profile.temperatureHint': 'Par défaut',
  'settings.provider.profile.maxOutputTokens': 'Tokens de sortie max.',
  'settings.provider.profile.timeout': 'Délai (ms)',
  'settings.provider.profile.streaming': 'Réponse en flux',
  'settings.provider.profile.enabled': 'Activer ce profil',
  'settings.provider.profile.capabilityUnknown': 'Capacités inconnues',
  'settings.provider.profile.deleteTitle': 'Supprimer le profil de modèle ?',
  'settings.provider.profile.deleteDescription':
    '« {{name}} » sera supprimé. Les clés du fournisseur ne sont pas modifiées.',
  'settings.provider.profile.nameRequired':
    'Un profil doit avoir un nom de 100 caractères maximum.',
  'settings.provider.profile.instanceRequired':
    'Sélectionnez une instance de fournisseur.',
  'settings.provider.profile.modelRequired': 'Saisissez un ID de modèle.',
  'settings.provider.profile.maxOutputInvalid':
    'Les tokens de sortie doivent être compris entre 1 et 32000.',
  'settings.provider.profile.timeoutInvalid':
    'Le délai doit être compris entre 1000 et 300000 ms.',
  'settings.provider.profile.temperatureInvalid':
    'La température doit être comprise entre 0 et 2, ou vide.',
  'settings.provider.effort.minimal': 'Minimal',
  'settings.provider.effort.off': 'Désactivé',
  'settings.provider.effort.low': 'Faible',
  'settings.provider.effort.medium': 'Moyen',
  'settings.provider.effort.high': 'Élevé',
  'settings.provider.effort.xhigh': 'Très élevé',
}
