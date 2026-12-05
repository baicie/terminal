import hostsManagement from './hosts-management'

export default {
  ...hostsManagement,
  // Hosts
  'hosts.title': 'Hôtes',
  'hosts.count': '{{count}} hôte(s)',
  'hosts.search': 'Rechercher un hôte ou ssh user@hostname...',
  'hosts.connect': 'CONNECTER',
  'hosts.reload': 'Actualiser',
  'hosts.newHost': 'NOUVEL HÔTE',
  'hosts.terminal': 'TERMINAL',
  'hosts.serial': 'SÉRIE',
  'hosts.addHost': 'Ajouter un hôte',
  'hosts.sshHost': 'Hôte SSH',
  'hosts.importFromFile': 'Importer depuis un fichier...',
  'hosts.noHosts': 'Aucun hôte trouvé',
  'hosts.noHostsYet': 'Aucun hôte pour le moment',
  'hosts.tryDifferentSearch': 'Essayez un autre terme de recherche',
  'hosts.addFirstHost': 'Ajoutez votre premier hôte pour commencer',
  'hosts.inviteMembers': 'Inviter des membres',
  'hosts.inviteDesc':
    'Partagez cet espace de travail avec votre équipe pour collaborer sur les hôtes et les extraits.',
  'hosts.noHostConnected': 'Aucun hôte connecté',
  'hosts.selectHostFromSidebar':
    'Sélectionnez un hôte dans la barre latérale pour démarrer le transfert SFTP',
  'hosts.grid': 'Grille',
  'hosts.list': 'Liste',
  'hosts.tags': 'Étiquettes',
  'hosts.calendar': 'Calendrier',
  'hosts.invite': 'Inviter',
  'hosts.sshAuth': 'ssh, {{username}}',
  'hosts.copySsh': 'Copier la commande SSH',
  'hosts.moreActions': "Plus d'actions pour {{name}}",
  'hosts.deleteConfirm':
    'Supprimer « {{name}} » ? Ses identifiants enregistrés, son groupe et son statut de favori seront définitivement supprimés. Cette action est irréversible.',
  'hosts.deleted': 'Hôte « {{name}} » supprimé',
  'hosts.deleteFailed': "Échec de la suppression de l'hôte : {{message}}",

  // Quick Connect
  'quickConnect.title': 'Connexion rapide',
  'quickConnect.description': 'Connexion a {{hostname}} sur le port {{port}}.',
  'quickConnect.descriptionEmpty':
    "Saisissez les informations d'authentification SSH.",
  'quickConnect.usernameRequired': "Le nom d'utilisateur est requis.",
  'quickConnect.passwordRequired': 'Le mot de passe est requis.',
  'quickConnect.privateKeyRequired': 'La cle privee est requise.',
  'quickConnect.certificateRequired': 'Le certificat SSH est requis.',
  'quickConnect.certificateAuth': 'Certificat SSH',
  'quickConnect.invalidTarget': 'Saisissez un hote SSH valide.',
  'quickConnect.invalidPort': 'Saisissez un port compris entre 1 et 65535.',
  'quickConnect.unsupportedArguments':
    'Seuls host, user@host, user@host:port et ssh user@host -p PORT sont pris en charge.',

  // Host dialog
  'hostDialog.editHost': "Modifier l'hôte",
  'hostDialog.newHost': 'Nouvel hôte',
  'hostDialog.hostname': "Nom d'hôte",
  'hostDialog.port': 'Port',
  'hostDialog.username': "Nom d'utilisateur",
  'hostDialog.group': 'Groupe',
  'hostDialog.authentication': 'Authentification',
  'hostDialog.jumpHost': 'Hôte de rebond (Bastion)',
  'hostDialog.jumpHostAuth': 'Auth. de rebond',
  'hostDialog.privateKey': 'Clé privée',
  'hostDialog.keyPassphrase': 'Phrase secrète (optionnel)',
  'hostDialog.startupCommand': 'Commande de démarrage (optionnel)',
  'hostDialog.portForwards': 'Transferts de port',
  'hostDialog.password': 'Mot de passe',
  'hostDialog.configurePortForwards': 'Configurer ({{count}})',
  'hostDialog.noGroup': 'Aucun groupe',
  'hostDialog.directConnection': 'Connexion directe',
  'hostDialog.useDefaultAuth': "Utiliser l'auth. par défaut",
  'hostDialog.passwordAuth': 'Mot de passe',
  'hostDialog.sshKeyAuth': 'Clé SSH',
  'hostDialog.sshAgentAuth': 'Agent SSH',
  'hostDialog.sshAgentHint':
    "Utilise l'agent SSH de votre système (ssh-agent, Pageant, Windows OpenSSH Agent) pour l'authentification. Aucun mot de passe ou fichier de clé requis.",
  'hostDialog.browse': 'Parcourir',
  'hostDialog.saving': 'Enregistrement...',
  'hostDialog.connectBastion': 'Se connecter via un serveur de rebond',
  'hostDialog.deleteHost': "Supprimer l'hôte",
  'hostDialog.deleteConfirm':
    'Êtes-vous sûr de vouloir supprimer "{{name}}" ? Cette action est irréversible.',
  'hostDialog.placeholderName': 'Mon serveur',
  'hostDialog.placeholderHostname': '192.168.1.1 ou exemple.com',
  'hostDialog.placeholderUsername': 'root',
  'hostDialog.placeholderPassword': '••••••••',
  'hostDialog.placeholderPrivateKey': '-----BEGIN OPENSSH PRIVATE KEY-----',

  // Sidebar
  'sidebar.searchHosts': 'Rechercher des hôtes...',
  'sidebar.favorites': 'Favoris',
  'sidebar.sessions': 'SESSIONS',
  'sidebar.localTerminal': 'Terminal local',
  'sidebar.collapse': 'Réduire la barre latérale',
  'sidebar.expand': 'Développer la barre latérale',

  // Boîte de dialogue hôte (nettoyage i18n, 2026-11-07)
  'hosts.form.newHost': 'Nouvel hôte',
  'hosts.form.editHost': "Modifier l'hôte",
  'hosts.form.name': 'Nom',
  'hosts.form.namePlaceholder': 'Mon serveur',
  'hosts.form.hostname': "Nom d'hôte",
  'hosts.form.hostnamePlaceholder': '192.168.1.1 ou example.com',
  'hosts.form.port': 'Port',
  'hosts.form.username': "Nom d'utilisateur",
  'hosts.form.group': 'Groupe',
  'hosts.form.noGroup': 'Aucun groupe',
  'hosts.form.jumpHost': 'Hôte de rebond (Bastion)',
  'hosts.form.directConnection': 'Connexion directe',
  'hosts.form.jumpHostDesc': 'Se connecter via un hôte de rebond',
  'hosts.form.jumpHostAuth': 'Authentification du rebond',
  'hosts.form.defaultAuth': "Utiliser l'authentification par défaut",
  'hosts.form.authentication': 'Authentification',
  'hosts.form.password': 'Mot de passe',
  'hosts.form.sshKey': 'Clé SSH',
  'hosts.form.sshAgent': 'Agent SSH',
  'hosts.form.sshCertificate': 'Certificat SSH',
  'hosts.form.privateKey': 'Clé privée',
  'hosts.form.keyPassphrase': 'Phrase secrète de la clé (facultatif)',
  'hosts.form.browse': 'Parcourir',
  'hosts.form.agentHint':
    "Utilise l'agent SSH du système (ssh-agent, Pageant, OpenSSH Windows). Aucun mot de passe ni fichier de clé requis.",
  'hosts.form.certificate': 'Certificat SSH',
  'hosts.form.certificateHint':
    'Certificat utilisateur OpenSSH (base64, signé par une clé CA)',
  'hosts.form.signingKey': 'Clé privée de signature',
  'hosts.form.signingKeyHint':
    'Clé privée utilisée pour présenter le certificat au serveur',
  'hosts.form.passphraseHint': 'Phrase secrète de la clé de signature',
  'hosts.form.forwardAgent': "Transférer l'agent SSH",
  'hosts.form.forwardAgentDesc':
    'Autoriser cet hôte à utiliser les identités de votre agent SSH local.',
  'hosts.form.shellIntegration': 'Intégration shell distante',
  'hosts.form.disabled': 'Désactivé',
  'hosts.form.shellIntegrationDesc':
    "Ajoute des marqueurs cwd et d'état uniquement si activé.",
  'hosts.form.startupCommand': 'Commande de démarrage (facultatif)',
  'hosts.form.environment': "Variables d'environnement",
  'hosts.form.configureEnvironment': "Configurer l'environnement ({{count}})",
  'hosts.form.portForwards': 'Redirections de ports',
  'hosts.form.configurePortForwards': 'Configurer les redirections ({{count}})',
  'hosts.form.deleteHost': "Supprimer l'hôte",
  'hosts.form.deleteConfirm':
    'Voulez-vous vraiment supprimer « {{name}} » ? Cette action est irréversible.',
  'hosts.form.saving': 'Enregistrement…',
  'hosts.form.environmentEmpty':
    'Aucune variable configurée. Cliquez sur « Ajouter une variable ».',
  'hosts.form.addVariable': 'Ajouter une variable',
  'hosts.form.checkFields': 'Vérifiez le formulaire',
  'hosts.toast.requiredFields':
    'Renseignez les champs obligatoires (nom, hôte, utilisateur)',
  'hosts.toast.updated': 'Hôte mis à jour',
  'hosts.toast.created': 'Hôte créé',
  'hosts.toast.saveFailed': "Échec de l'enregistrement de l'hôte",
  'hosts.import.title': 'Importer depuis une config ssh',
  'hosts.import.description':
    'Lit un seul fichier que vous choisissez. Rien n’est écrit avant votre confirmation, et les hôtes existants ne sont jamais écrasés.',
  'hosts.import.chooseFile': 'Choisir un fichier de config',
  'hosts.import.pasteInstead': 'Coller la config à la place',
  'hosts.import.pasteLabel': 'Texte de config SSH',
  'hosts.import.pastePlaceholder': 'Host web\n  HostName web.example.test',
  'hosts.import.parsePasted': 'Lire ce texte',
  'hosts.import.pastedPath': 'texte collé',
  'hosts.import.sourcePath': 'Source : {{path}}',
  'hosts.import.warnings': '{{count}} avertissement(s)',
  'hosts.import.selectAll': 'Tout sélectionner ({{count}})',
  'hosts.import.willCreate': 'à créer',
  'hosts.import.duplicate': 'déjà enregistré',
  'hosts.import.cannotImport': 'import impossible',
  'hosts.import.keyFile': 'fichier de clé : {{path}}',
  'hosts.import.created': '{{count}} hôte(s) importé(s)',
  'hosts.import.resultTitle': '{{count}} hôte(s) importé(s)',
  'hosts.import.confirm': 'Importer {{count}}',
  'common.done': 'Terminé',
  'hosts.identityFile.title': 'Cet hôte attend un fichier de clé sur le disque',
  'hosts.identityFile.explain':
    'Il a été importé depuis une config ssh qui nommait le fichier ci-dessus. L’application ne lit pas les fichiers d’elle-même pendant une connexion ; collez la clé ci-dessous pour la stocker dans le coffre.',
  'hosts.identityFile.bindAction': 'Associer la clé',
  'hosts.share.noStoredCredential':
    'Cet hôte n’a aucun mot de passe ni clé enregistré, il n’y a donc rien à partager. Partagez-le sans identifiants, ou enregistrez d’abord un identifiant.',
  'hosts.share.referenceUnreadable':
    'Cet hôte a un identifiant enregistré que cette version ne peut pas lire, il ne peut donc pas être partagé. Réenregistrez-le d’abord.',
  'hosts.share.encryptionRequired':
    'Un mot de passe ou une clé partagé doit être chiffré. Définissez un mot de passe de chiffrement, ou partagez l’hôte sans identifiants.',
  'hosts.clearCredential.action': 'Oublier l’identifiant enregistré',
  'hosts.clearCredential.title': 'Oublier l’identifiant enregistré ?',
  'hosts.clearCredential.description':
    'Le mot de passe ou la clé enregistré pour cet hôte sera supprimé du coffre. L’hôte, ses groupes, ses étiquettes et ses favoris restent. Une nouvelle authentification sera demandée à la prochaine connexion.',
  'hosts.clearCredential.confirm': 'Effacer l’identifiant',
  'hosts.clearCredential.done': 'Identifiant enregistré effacé',
  'hosts.clearCredential.failed': 'Impossible d’effacer l’identifiant',
  'hosts.clearCredential.damaged':
    'La référence d’identifiant enregistrée est illisible : cet hôte refusera de se connecter. L’effacer retire la référence inutilisable et conserve l’hôte ainsi que ses réglages.',
  'hosts.vault.createTitle':
    'Un coffre est nécessaire pour stocker ce mot de passe',
  'hosts.vault.createBody':
    'Les secrets ne vont jamais dans la base. Créez un coffre ici et l’enregistrement reprend avec ce que vous avez déjà saisi.',
  'hosts.vault.createAction': 'Créer un coffre',
  'hosts.vault.unlockTitle': 'Le coffre est verrouillé',
  'hosts.vault.unlockBody':
    'Déverrouillez-le ici et l’enregistrement reprend avec ce que vous avez déjà saisi.',
  'hosts.vault.unlockAction': 'Déverrouiller le coffre',
  'hosts.vault.unusableTitle': 'Le coffre n’a pas pu être lu',
  'hosts.vault.unusableBody':
    'Rien n’a été enregistré. Vérifiez la page Coffres, ou utilisez un agent SSH ou un mot de passe saisi à la connexion.',
  'hosts.vault.masterPassword': 'Mot de passe maître du coffre',
  'hosts.loadFailed': 'Échec du chargement des hôtes.',
  'hosts.form.dialogDescription':
    'Configurez la connexion, l’authentification et les options avancées de cet hôte.',
  'hosts.form.discardTitle': 'Abandonner les modifications ?',
  'hosts.form.discardDescription':
    'Les modifications de cet hôte ne sont pas enregistrées. Fermer les abandonnera.',
  'hosts.form.discard': 'Abandonner',
  'hosts.form.keepEditing': 'Continuer',

  // Host connection summary and test connection
  'hosts.testConnection.summaryTitle': 'Résumé de la connexion',
  'hosts.testConnection.summaryDescription':
    'Cible, authentification et stockage utilisés pour ce test.',
  'hosts.testConnection.action': 'Tester la connexion',
  'hosts.testConnection.testing': 'Test en cours...',
  'hosts.testConnection.target': 'Cible',
  'hosts.testConnection.authentication': 'Authentification',
  'hosts.testConnection.jump': 'Hôte intermédiaire',
  'hosts.testConnection.direct': 'Connexion directe',
  'hosts.testConnection.credential': 'Identifiant',
  'hosts.testConnection.agentCredential': 'Agent SSH (aucun secret stocké)',
  'hosts.testConnection.temporaryCredential':
    'Saisie non enregistrée (test uniquement)',
  'hosts.testConnection.notStored': 'Non stocké',
  'hosts.testConnection.legacyCredential':
    'Stocké sur cet hôte (ancien format)',
  'hosts.testConnection.unreadableCredential':
    "L'identifiant stocké est illisible",
  'hosts.testConnection.storedAt': '{{provider}} · version {{version}}',
  'hosts.testConnection.invalidTarget':
    "Indiquez un nom d'hôte, un port entre 1 et 65535 et un nom d'utilisateur avant le test.",
  'hosts.testConnection.credentialRequired':
    'Saisissez un mot de passe ou une clé privée, ou configurez un identifiant stocké, avant le test.',
  'hosts.testConnection.jumpUnavailable':
    "L'hôte intermédiaire sélectionné est indisponible.",
  'hosts.testConnection.systemProviderTestUnsupported':
    "Tester un brouillon modifié avec un justificatif stocké sur cet appareil n'est pas encore pris en charge. Saisissez un justificatif temporaire ou enregistrez puis connectez-vous.",
  'hosts.testConnection.invalidTitle': 'Vérifiez le formulaire',
  'hosts.testConnection.phaseHostKey': "Vérification de la clé d'hôte",
  'hosts.testConnection.phaseConnecting': 'Connexion et authentification',
  'hosts.testConnection.phaseClosing': 'Fermeture de la connexion de test',
  'hosts.testConnection.successTitle': 'Connexion réussie',
  'hosts.testConnection.success': 'Authentification terminée en {{duration}}.',
  'hosts.testConnection.failedTitle': 'Échec du test de connexion',
  'hosts.testConnection.cleanupFailedTitle':
    'Connexion réussie, mais nettoyage impossible',
  'hosts.testConnection.cleanupFailed':
    "Le test s'est authentifié, mais sa session temporaire n'a pas pu être fermée. Fermez-la depuis la liste des sessions ou reconnectez-vous.",
  'hosts.testConnection.timeout': 'Le test a expiré après {{duration}}.',
  'hosts.testConnection.cancelled': 'Test de connexion annulé.',
  'hosts.testConnection.elapsed': 'Durée : {{duration}}',
  'hosts.testConnection.hostKeyPromptTitle': "Vérifier la clé d'hôte",
  'hosts.testConnection.hostKeyPromptDescription':
    "{{role}} {{host}}:{{port}} a présenté une clé que cet appareil n'a pas encore approuvée.",
  'hosts.testConnection.hostKeyChangedTitle': "La clé d'hôte a changé",
  'hosts.testConnection.hostKeyChangedDescription':
    'La clé présentée par {{host}}:{{port}} ne correspond plus à la clé approuvée. Le test a été bloqué.',
  'hosts.testConnection.trustOnce': 'Approuver pour ce test uniquement',
  'hosts.testConnection.trustAndSave': 'Approuver et enregistrer',
  'hosts.testConnection.trusting': 'Enregistrement...',
  'hosts.connect.blocked': 'Cet hôte ne peut pas encore se connecter',
  'hosts.connectCredential.title': 'Se connecter avec un mot de passe',
  'hosts.connectCredential.description':
    'Connexion à {{name}} ({{user}}@{{hostname}}). Rien n’est enregistré sauf si vous l’enregistrez ensuite.',
  'hosts.connectCredential.passwordLabel': 'Mot de passe',
  'hosts.connectCredential.passwordRequired':
    'Saisissez un mot de passe pour vous connecter',
  'hosts.connectCredential.keyLabel': 'Clé privée',
  'hosts.connectCredential.keyRequired':
    'Collez la clé privée pour vous connecter',
  'hosts.connectCredential.passphraseLabel': 'Phrase de passe (facultatif)',
  'hosts.connectCredential.notSaved':
    'Cet identifiant sert uniquement à cette connexion.',
  'hosts.connectCredential.connect': 'Se connecter',
  'hosts.saveCredential.title': 'Enregistrer cet identifiant ?',
  'hosts.saveCredential.description':
    'L’identifiant pour {{name}} ({{user}}@{{hostname}}) a fonctionné. L’enregistrer pour ne pas le ressaisir ?',
  'hosts.saveCredential.whyNow':
    'Cette question n’est posée qu’après une connexion réussie : rien de non vérifié n’est enregistré.',
  'hosts.saveCredential.save': 'Enregistrer',
  'hosts.saveCredential.notNow': 'Pas maintenant',
}
