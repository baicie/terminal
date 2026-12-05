export default {
  'settings.credentialStorage': '凭据存储',
  'settings.credentialStorageDesc':
    '除 Vault 外，此设备还可使用操作系统凭据存储。',
  'settings.credentialProviderKeychain': 'macOS 钥匙串',
  'settings.credentialProviderWindows': 'Windows 凭据管理器',
  'settings.credentialProviderSecretService': 'Secret Service',
  'settings.credentialProviderVault': 'Vault',
  'settings.credentialProviderAvailable': '可用',
  'settings.credentialProviderLocked': '已锁定',
  'settings.credentialProviderDenied': '访问被拒绝',
  'settings.credentialProviderUnavailable': '不可用',
  'settings.credentialProviderUnsupported': '不支持',
  'settings.credentialMigrationAction': '将模型 key 移到本机',
  'settings.credentialMigrationTitle': '移动模型 API key？',
  'settings.credentialMigrationDescription':
    '将把 {{count}} 个模型 API key 从 Vault 移到 {{provider}}。每个 key 都会先读回验证，再删除 Vault 副本。',
  'settings.credentialMigrationConfirm': '移动 key',
  'settings.credentialMigrationSuccess': '已移动 {{count}} 个模型 key。',
  'settings.credentialMigrationPartial':
    '已移动 {{migrated}} 个，失败 {{failed}} 个。可重试续跑。',
  'settings.credentialRebindToDevice': '移到本机存储',
  'settings.credentialRebindToVault': '移回 Vault',
  'settings.credentialRebindTitle': '移动已存凭据？',
  'settings.credentialRebindDescription':
    '将从当前存储读回凭据，写入 {{provider}} 并验证后，才删除旧存储中的副本。',
  'settings.credentialRebindConfirm': '移动凭据',
  'settings.credentialRebindSuccess': '凭据已移到 {{provider}}。',
  'settings.credentialRebindFailure': '无法移动凭据。',
  'settings.credentialRebindConflict': '迁移期间凭据发生了变化，本次没有移动。',
  'settings.credentialRebindRetry': '迁移 journal 已保留，可重试继续。',
}
