# Signed Release Preparation

日期: 2026-12-03

## 状态

`SIGNED_RELEASE = BLOCKED_EXTERNAL`

仓库当前只有：

- `unsigned-qa`：内部 QA 安装包，无 OS 签名、无 updater 签名；
- `updater-signed`：需要 `TAURI_SIGNING_PRIVATE_KEY` 与受信任的
  `TAURI_UPDATER_PUBKEY`，不等于 Windows Authenticode 或 Apple Developer ID。

`fully-signed` 在 release workflow 中保留为 fail-closed guard，不在可选项里。

## 1. 三种等级

| 等级 | 含义 | 当前状态 |
| --- | --- | --- |
| A. Unsigned QA | 内部测试安装包 | 可用 |
| B. Updater-signed | Tauri updater 载荷有 minisign 签名 | 密钥未配置 |
| C. Fully signed public release | Developer ID + notarization + Authenticode + updater | BLOCKED_EXTERNAL |

不得把 B 描述成 C。

## 2. macOS 检查

需要：

- 合法 `Developer ID Application` 证书与私钥；
- 正确 Team ID；
- notarization 凭据（Apple ID + app-specific credential + team，或 API key）；
- bundle identifier `com.baicie.termius`；
- arm64 与 x86_64 产物分别签名与公证。

身份验证：

```bash
security find-identity -v -p codesigning
codesign -dv --verbose=4 "<App.app>"
spctl --assess --type execute --verbose=4 "<App.app>"
xcrun notarytool history --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID"
```

发布前每个 DMG 还需记录 SHA-256。

## 3. Windows 检查

需要：

- 合法代码签名证书或受信任签名服务；
- Publisher identity 与产品发布身份一致；
- SHA-256 + RFC3161 timestamp；
- NSIS 安装器与安装后 PE 均已签名。

验证：

```powershell
signtool verify /pa /all "<installer>.exe"
Get-AuthenticodeSignature "<installer>.exe" | Format-List
```

不得用自签名证书冒充公开受信任身份。

## 4. Updater 检查

需要：

- 受信任的生产 Tauri updater 私钥；
- 与私钥匹配的 public key；
- `tauri.conf.json` 中不再是
  `REPLACE_WITH_TAURI_UPDATER_PUBLIC_KEY`；
- `latest.json` 四个平台条目、URL、版本与签名均有效。

一次性测试密钥必须与生产密钥隔离，不得写入仓库或日志。

## 5. Artifact manifest

正式 manifest 至少包含：

```
candidateVersion
sourceCommit
sourceFingerprint
platform
architecture
artifactName
artifactSha256
binarySha256
buildManifestHash
bundleIdentifier
signerIdentity
signatureVerified
notarizationVerified
updaterSignatureVerified
qualificationResult
```

签名状态必须来自 `codesign` / `signtool` / `tauri signer verify` 等实际工具，
不能来自构建参数或人工填写。

## 6. 负向门禁

以下任一情况必须阻止正式发布：

- 签名身份缺失或错误；
- notarization 失败；
- updater signature 错误；
- public key 不匹配；
- installer 被替换；
- binary 或 source fingerprint 不一致；
- 任一正式验收未完成；
- unsigned QA 被标记为 fully signed。

现有 `verify-release-qualification.mjs` 与
`verify-updater-manifest.mjs` 已覆盖部分门禁；OS 签名与 notarization
必须在真实凭据可用后补真实验证结果。

## 7. 当前阻塞

```
SIGNED_RELEASE = BLOCKED_EXTERNAL
```

原因：

- 无 Apple Developer ID / notarization 凭据；
- 无 Windows Authenticode 身份；
- `tauri.conf.json` updater pubkey 仍是占位符；
- 无生产 updater 私钥。

不伪造证书、签名状态、notarization 结果或更新包。
