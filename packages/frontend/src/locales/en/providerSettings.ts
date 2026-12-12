export default {
  'settings.provider.description':
    'Provider instances, their model catalog, and the profiles that use them.',
  'settings.provider.instancesTitle': 'Provider instances',
  'settings.provider.instancesDescription':
    'Connections to a model provider. API keys stay in the vault.',
  'settings.provider.instancesEmpty': 'No provider instance yet.',
  'settings.provider.instancesEmptyHint':
    'Add a provider instance to set an endpoint and credential status.',
  'settings.provider.addInstance': 'Add provider',
  'settings.provider.catalogTitle': 'Model catalog',
  'settings.provider.catalogDescription':
    'Models exposed by the selected provider. Manual entries show unknown capabilities until edited.',
  'settings.provider.catalogNoInstance': 'Select a provider instance',
  'settings.provider.catalogNoInstanceHint':
    'The model catalog belongs to one provider instance.',
  'settings.provider.catalogEmpty': "This provider's model catalog is empty.",
  'settings.provider.catalogEmptyHint':
    'Add a model, or enter a model ID directly in a profile.',
  'settings.provider.profilesTitle': 'Model profiles',
  'settings.provider.profilesDescription':
    'Profiles bind a provider, model and request parameters for the assistant.',
  'settings.provider.profilesEmpty': 'No model profile yet.',
  'settings.provider.profilesEmptyHint':
    'Add a profile to choose where requests go and how they are made.',
  'settings.provider.profilesNoInstance': 'Add a provider first',
  'settings.provider.profilesNoInstanceHint':
    'Model profiles need a provider instance before they can be created.',
  'settings.provider.loading': 'Loading providers…',
  'settings.provider.loadFailed': 'Failed to load provider settings.',
  'settings.provider.configured': 'Configured',
  'settings.provider.missing': 'Missing',
  'settings.provider.enabled': 'Enabled',
  'settings.provider.disabled': 'Disabled',
  'settings.provider.neverTested': 'Not tested yet.',
  'settings.provider.instance.newTitle': 'New provider instance',
  'settings.provider.instance.editTitle': 'Edit provider instance',
  'settings.provider.instance.name': 'Name',
  'settings.provider.instance.namePlaceholder': 'My provider',
  'settings.provider.instance.preset': 'Preset',
  'settings.provider.instance.baseUrl': 'Base URL',
  'settings.provider.instance.baseUrlPlaceholder': 'https://api.example.com/v1',
  'settings.provider.instance.authMethod': 'Authentication',
  'settings.provider.instance.auth.none': 'None',
  'settings.provider.instance.auth.api-key': 'API key',
  'settings.provider.instance.auth.bearer-token': 'Bearer token',
  'settings.provider.instance.auth.oauth-device': 'OAuth device',
  'settings.provider.instance.apiKey': 'API key',
  'settings.provider.instance.apiKeyPlaceholder':
    'Enter a key to store or replace it',
  'settings.provider.instance.apiKeyConfiguredHint':
    'A key is stored. Leave this blank to keep it; typing a new key replaces it after save.',
  'settings.provider.instance.apiKeyMissingHint':
    'No key is stored. The key is written to the vault and never shown again.',
  'settings.provider.instance.clearKey': 'Clear key',
  'settings.provider.instance.clearTitle': 'Clear the stored API key?',
  'settings.provider.instance.clearDescription':
    'This deletes the key from the vault and clears the provider credential reference. Model profiles and other providers are unaffected.',
  'settings.provider.instance.enabled': 'Enable this provider',
  'settings.provider.instance.testTitle': 'Test connection',
  'settings.provider.instance.testModel': 'Test model id',
  'settings.provider.instance.testModelPlaceholder': 'gpt-4o-mini',
  'settings.provider.instance.test': 'Test Connection',
  'settings.provider.instance.testing': 'Testing…',
  'settings.provider.instance.testRequiresSave':
    'Save this provider instance before testing it.',
  'settings.provider.instance.testModelRequired': 'Enter a model ID to test.',
  'settings.provider.instance.testFailedPublic':
    'The connection test failed. The provider response was not shown.',
  'settings.provider.instance.testLatency': '{{ms}} ms',
  'settings.provider.instance.testAt': 'Last tested {{date}}',
  'settings.provider.instance.nameRequired': 'A provider needs a name.',
  'settings.provider.instance.endpointInvalid': 'Enter a valid URL.',
  'settings.provider.instance.endpointScheme':
    'Use https://, or http:// only for a server on this machine.',
  'settings.provider.instance.endpointPlaintext':
    'Plain HTTP to a remote host is refused. Use HTTPS, or a loopback address.',
  'settings.provider.instance.deleteTitle': 'Delete provider instance?',
  'settings.provider.instance.deleteDescription':
    '“{{name}}” and its model catalog will be deleted. Profiles that still reference it block deletion.',
  'settings.provider.instance.deleteInUse':
    'This provider instance is still used by a model profile. Delete or change that profile first.',
  'settings.provider.status.unconfigured': 'Unconfigured',
  'settings.provider.status.ready': 'Ready',
  'settings.provider.status.missing-credential': 'Missing credential',
  'settings.provider.status.damaged-credential-ref': 'Damaged credential',
  'settings.provider.status.unsupported-protocol': 'Unsupported protocol',
  'settings.provider.status.endpoint-refused': 'Endpoint refused',
  'settings.provider.status.testing': 'Testing',
  'settings.provider.status.reachable': 'Reachable',
  'settings.provider.status.unauthorized': 'Unauthorized',
  'settings.provider.status.forbidden': 'Forbidden',
  'settings.provider.status.rate-limited': 'Rate limited',
  'settings.provider.status.offline': 'Offline',
  'settings.provider.status.disabled': 'Disabled',
  'settings.provider.status.unknown': 'Unknown status',
  'settings.provider.catalog.add': 'Add model',
  'settings.provider.catalog.modelId': 'Model ID',
  'settings.provider.catalog.modelIdPlaceholder': 'gpt-4o-mini',
  'settings.provider.catalog.displayName': 'Display name',
  'settings.provider.catalog.displayNamePlaceholder': 'Optional label',
  'settings.provider.catalog.source': 'Source',
  'settings.provider.catalog.source.manual': 'Manual',
  'settings.provider.catalog.source.preset': 'Preset',
  'settings.provider.catalog.source.discovery': 'Discovered',
  'settings.provider.catalog.source.legacy': 'Legacy',
  'settings.provider.catalog.contextWindow': 'Context window',
  'settings.provider.catalog.contextWindowPlaceholder': 'Tokens',
  'settings.provider.catalog.maxOutputTokens': 'Max output tokens',
  'settings.provider.catalog.maxOutputTokensPlaceholder': 'Tokens',
  'settings.provider.catalog.capabilities': 'Capabilities',
  'settings.provider.catalog.capability.textInput': 'Text input',
  'settings.provider.catalog.capability.textOutput': 'Text output',
  'settings.provider.catalog.capability.streaming': 'Streaming',
  'settings.provider.catalog.capability.reasoning': 'Reasoning',
  'settings.provider.catalog.capability.toolCalling': 'Tool calling',
  'settings.provider.catalog.reasoningEfforts': 'Reasoning efforts',
  'settings.provider.catalog.reasoningEffortsHint':
    'Only the selected efforts are offered in model profiles.',
  'settings.provider.catalog.modelIdRequired': 'Enter a model ID.',
  'settings.provider.catalog.contextInvalid':
    'Context window must be a positive whole number.',
  'settings.provider.catalog.maxOutputInvalid':
    'Max output must be a positive whole number and cannot exceed the context window.',
  'settings.provider.catalog.deleteTitle': 'Delete model?',
  'settings.provider.catalog.deleteDescription':
    '“{{model}}” will be removed from this provider catalog.',
  'settings.provider.profile.add': 'Add model profile',
  'settings.provider.profile.name': 'Name',
  'settings.provider.profile.namePlaceholder': 'Assistant profile',
  'settings.provider.profile.instance': 'Provider instance',
  'settings.provider.profile.model': 'Model',
  'settings.provider.profile.modelFromCatalog': 'From catalog',
  'settings.provider.profile.modelManual': 'Manual model ID',
  'settings.provider.profile.selectModel': 'Select a model',
  'settings.provider.profile.noModels':
    'This provider has no catalog entries yet. Add one or enter a manual model ID.',
  'settings.provider.profile.manualModelIdPlaceholder': 'model-id',
  'settings.provider.profile.reasoningEffort': 'Reasoning effort',
  'settings.provider.profile.reasoningDefault': 'Provider default',
  'settings.provider.profile.reasoningAvailable':
    'This model declares reasoning support.',
  'settings.provider.profile.reasoningUnsupported':
    'This model does not declare reasoning support.',
  'settings.provider.profile.reasoningUnknown':
    'Capabilities are unknown for a manual model ID, so reasoning effort is off.',
  'settings.provider.profile.temperature': 'Temperature',
  'settings.provider.profile.temperatureHint': 'Default',
  'settings.provider.profile.maxOutputTokens': 'Max output tokens',
  'settings.provider.profile.timeout': 'Timeout (ms)',
  'settings.provider.profile.streaming': 'Stream the response',
  'settings.provider.profile.enabled': 'Enable this profile',
  'settings.provider.profile.capabilityUnknown': 'Unknown capabilities',
  'settings.provider.profile.deleteTitle': 'Delete model profile?',
  'settings.provider.profile.deleteDescription':
    '“{{name}}” will be removed. Stored provider keys are not changed.',
  'settings.provider.profile.nameRequired':
    'A profile needs a name of at most 100 characters.',
  'settings.provider.profile.instanceRequired':
    'Select a provider instance.',
  'settings.provider.profile.modelRequired': 'Enter a model ID.',
  'settings.provider.profile.maxOutputInvalid':
    'Max output tokens must be between 1 and 32000.',
  'settings.provider.profile.timeoutInvalid':
    'Timeout must be between 1000 and 300000 ms.',
  'settings.provider.profile.temperatureInvalid':
    'Temperature must be between 0 and 2, or empty.',
  'settings.provider.effort.minimal': 'Minimal',
  'settings.provider.effort.low': 'Low',
  'settings.provider.effort.medium': 'Medium',
  'settings.provider.effort.high': 'High',
  'settings.provider.effort.xhigh': 'Extra high',
}
