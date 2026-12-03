# Windows Release Qualification Environment

日期: 2026-12-03

## 状态

| 项 | 结果 |
| --- | --- |
| `WINDOWS_INSTALL_UPGRADE` | **NOT_RUN / BLOCKED_EXTERNAL_WINDOWS_ENVIRONMENT** |
| `INSTALLER_IDENTITY_CONSISTENCY` | **NOT_RUN / BLOCKED_EXTERNAL_SIGNING** |
| 当前可用证据 | `windows-latest` 上共享 profile 的 fail-closed 预检 |
| 当前候选 B | 尚未在 Windows 构建 |

`windows-latest` 的共享 runner 不是安装隔离环境。现有 job 只能证明
`windows-isolation-check.ps1` 会拒绝共享 profile；它不能执行真实 NSIS 安装。

## 1. 环境要求

按优先级：

1. 一次性 Windows VM；
2. 专用 Windows runner；
3. 专用一次性 Windows 用户；
4. 以上都缺失时，只交付本文件、预检脚本和阻塞记录。

专用 runner 标签固定为：

```
self-hosted
Windows
X64
terminal-release-qa
```

不得把普通 `self-hosted` 默认视为隔离环境。每次安装前必须满足：

- 当前 SID 是一次性用户，不是 runner SID、SYSTEM 或 RID 500；
- Known Folders 位于该用户 profile 内，无 reparse point；
- profile 路径规范且 owner 为测试用户；
- 交互式桌面可用，不是 Session 0；
- WebView2 Runtime 可用；
- 安装器与注册表均为 per-user / current-user；
- 测试前后没有其他 Termius 安装或用户数据；
- runner 不会睡眠、锁屏或自动注销。

## 2. 环境预检

```powershell
pwsh -NoProfile -File scripts/verify-install/windows-environment-preflight.ps1 `
  -ExpectedSid <test-user-sid> `
  -RunnerSid <runner-sid> `
  -Mode disposable-vm `
  -TestRoot C:\Users\terminal-qa `
  -InstallerScope per-user `
  -RegistryScope current-user `
  -SourceCommit <candidate-sha> `
  -OutFile C:\runner-temp\windows-environment-preflight.json
```

退出码：`0` = `safeToInstall=true`；`1` = 有 blocker；`2` = 调用或输出路径非法。

报告字段：

```json
{
  "schemaVersion": 1,
  "sourceCommit": "<40-hex>",
  "runnerIdentity": "<identity>",
  "isolationMode": "disposable-vm",
  "runnerSid": "S-1-5-...",
  "testUserSid": "S-1-5-...",
  "desktopAvailable": true,
  "webview2Available": true,
  "canonicalProfileVerified": true,
  "installerScopeVerified": true,
  "registryScopeVerified": true,
  "safeToInstall": true,
  "blockers": []
}
```

只有 `safeToInstall=true` 才允许执行安装器。

## 3. 候选 A 与候选 B

- A：真实历史安装包，必须记录 SHA-256 与版本。
- B：**本轮冻结候选源码构建的 NSIS 安装器**，不是历史 `dev.2`。

当前 `upgrade-e2e.yml` 的 `windows-nsis-upgrade` 使用 A=`dev.1`、B=`dev.2`，
只能作为历史升级证据；不能据此宣称当前候选完成升级。

候选 B 构建命令（在 Windows 构建机）：

```powershell
pnpm install --frozen-lockfile
pnpm tauri build --bundles nsis --config '{"version":"<candidate-version>"}'
```

记录：

```
versionA / versionB
sourceCommitB / sourceFingerprintB
architectureA / architectureB
installerSha256A / installerSha256B
binarySha256B
bundleIdentifierA / bundleIdentifierB
installerScopeA / installerScopeB
signatureStatusA / signatureStatusB
```

安装前必须重新计算 A/B SHA-256；禁止从临时路径取包。

## 4. 真实 A → B 验收

```powershell
node scripts/verify-install/upgrade-e2e.mjs run --platform win32 `
  --a-installer <A-setup.exe> `
  --b-installer <B-setup.exe> `
  --expect-a-sha256 <sha> `
  --expect-b-sha256 <sha> `
  --expect-a-version <versionA> `
  --expect-b-version <versionB> `
  --expect-identifier com.baicie.termius `
  --expect-new-host-columns agent_forwarding,shell_integration `
  --expect-backup `
  --work-dir upgrade-windows-current `
  --report-dir upgrade-windows-current-report
```

必须验证：

- `USER_DATA_PRESERVED`
- `DATABASE_MIGRATION_COMPLETED`
- `VAULT_REFERENCES_VALID`
- `WORKSPACE_RESTORED`
- `SETTINGS_PRESERVED`
- `BACKUP_READABLE`

升级后实际使用：

- PowerShell、CMD、真实 SSH、SFTP 上传下载；
- Host A/B 隔离；
- 连接失败处理；
- 重启后配置读取。

## 5. 安装器身份

未签名产物只能给出 `UNSIGNED_ARTIFACT_IDENTITY`：

- NSIS 版本、安装后 PE 版本、ProductName、Architecture；
- 安装器与安装后 binary SHA-256；
- bundle identifier。

只有真实 Authenticode 产物才能给出 `SIGNED_ARTIFACT_IDENTITY`：

- `signtool verify /pa /all <installer>`；
- Publisher identity、Timestamp、证书链；
- 安装器哈希与发布 manifest 一致。

当前没有 Windows 代码签名证书，因此
`INSTALLER_IDENTITY_CONSISTENCY` 不能标记 PASS。

## 6. 清理

测试结束只清理本轮一次性资源：

- 测试用户 AppData 中的 Terminal/Termius 数据；
- 本轮安装目录、快捷方式、卸载注册项；
- 本轮进程、sshd fixture 与临时文件；
- 不删除其他任务或真实用户的数据。

若无法证明一次性环境，停止并记录
`BLOCKED_EXTERNAL_WINDOWS_ENVIRONMENT`，不得在共享 profile 上安装。
