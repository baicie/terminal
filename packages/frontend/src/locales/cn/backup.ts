export default {
  // 备份与恢复（RC TASK 04）。settings.ts 到 300 行上限时拆出，由 index.ts 合并回去。
  'settings.restoreMode': '恢复模式',
  'settings.restoreFromServer': '从服务器恢复',
  'settings.restoreSuccess': '恢复成功',
  'settings.restoreFailed': '恢复失败',
  'settings.restoreBackup': '从备份恢复',
  'settings.restoreBackupDesc':
    '用之前做的备份替换当前数据。你现在的数据会保留在旁边。',
  'settings.restoreListLoading': '正在读取备份…',
  'settings.restoreListEmpty': '还没有备份。在需要之前先做一个。',
  'settings.restoreAction': '恢复',
  'settings.restoreValidating': '正在检查备份…',
  'settings.restoreConfirmTitle': '这会替换你当前的数据',
  'settings.restoreReplacesHint':
    '当前的数据库与 Vault 会先被复制一份，恢复它即可撤销这次操作。',
  'settings.restoreExternalCredentials':
    '此备份引用了 {{count}} 个系统凭据条目，这些条目本身不在备份中。',
  'settings.restoreCredentialsVerified':
    '本机已找到相同 profile 与代际的系统条目，恢复后可直接使用。',
  'settings.restoreCredentialsNeedRebind':
    '有 {{count}} 个系统凭据条目缺失、属于其他设备 profile 或无法验证。数据库可以恢复，但连接前必须为主机或密钥重新绑定凭据。',
  'settings.restoreConfirmAction': '替换我的数据',
  'settings.restoreRunning': '正在恢复…',
  'settings.restoreDone': '恢复完成',
  'settings.restoreKeptPrevious': '原数据保存在',
  'settings.restoreRestartHint': '重启应用以完成。',
  'settings.restoreRefresh': '刷新',
  'settings.backupNow': '完整备份',
  'settings.backupNowDesc':
    '把数据库（主机、片段、设置、布局）与 Vault 一起复制一份。只有这份能完整恢复；下面的 JSON 导出无法携带凭据。',
  'settings.backupNowAction': '立即备份',
  'settings.backupNowRunning': '备份中…',
  'settings.backupNowDone': '备份完成',
  'settings.backupNowFailed': '备份失败',
}
