# GenUI 服务器资源卡 rc.12 验收记录

日期：2026-12-07  
范围：Terminal AI Dock 的只读“服务器资源”卡片

## 候选配对

| 项 | 值 |
| --- | --- |
| UI 版本 | `0.2.0-rc.12` |
| UI 提交 | `75404a070dd8bf1f1396b43667d7441562ce6d87` |
| UI tree | `cf9283ebf88e9418973af25f80fde6717bb2a8f2` |
| UI lockfile sha256 | `07573bb987eca4354ac44bbbc7c26b3046945d20bcffc45228d6327e4c151dc6` |
| Core 版本 | `0.2.0-rc.11` |
| Core tag / 提交 | `v0.2.0-rc.11` / `2cbe17357361d03a253b8a47f861b07bbcede070` |
| 配对模式 | `artifact` |
| Core 记录声明 | UI `1af4f853…` / `0.2.0-rc.11`（声明值，非 commit 门禁） |
| Terminal 分支 | `codex/rc12-vendor`（基于 `7dce4368`） |
| Terminal 提交 | `3852e336` vendor/验收；`e650c343` serde_json 安全更新 |
| Terminal 合并 | PR #224 → `2c821bca` |

配对报告来自 Release run `47795521627` / Publish run `47795624442` 的
`ui-release-pairing` artifact。

Registry 验证报告（`ui-registry-verification`）：

```text
version=0.2.0-rc.12
total=47 verified=47 propagationPending=0 contractMismatch=0
```

Publish preflight：`published=47 absent=0 failed=0`。重跑时全部包由
`skipExisting` 跳过，验证通过。

## Terminal vendor

- 目录：`vendor/genui/ui-75404a070dd8bf1f1396b43667d7441562ce6d87/`
- 11 个包：`@zeus-web/{ai-core,ai-primitives,ai-wc,button,card,data-grid,genui,input,select,virtual,zeus-compat}@0.2.0-rc.12`
- 每个 tarball 均按 registry `dist.integrity` 校验 sha512；`manifest.json` 记录 integrity 与 sha256。

## macOS 真实 Tauri 结果

命令：

```bash
node scripts/run-gui-e2e.mjs --spec ./specs/e2e-12-resource-two-hosts.e2e.mjs
```

结果：**PASS 1/1，26.3s**，真实 WKWebView + 两个独立 sshd fixture。

- 连接 `E2E Local` 与 `E2E Second`，两个 remote tab 均建立。
- 卡片随 active tab 切换，两次采集时间不同（`18:34:58` / `18:35:13`）。
- 返回第一台后采集时间再次更新（`18:35:14`），没有沿用旧的迟到结果。
- 真实读数：磁盘 `/` 5%，1-minute load 11.11 / 9.01，采集状态 `Collected`。
- macOS 无已验证内存解析器，`Memory` 为 `N/A`（与设计一致）。
- 关闭卡片后：`card=false`、`canvas=true`、`remoteTabs=2`。
- Case evidence：`verdict=PASS`，`failures=[]`。

证据：

- 截图：`docs/acceptance/assets/genui-rc12-macos-2026-12-07.png`
- JSON：`docs/acceptance/assets/genui-rc12-macos-2026-12-07.json`

## 代码与构建验证

- `pnpm typecheck`：通过
- `pnpm test`：401 files / 3513 tests 通过
- `pnpm --filter @terminal/frontend build:budget`：通过
  - initial gzip 132.60 KB
  - total gzip 767.83 KB（预算 776 KB）
- `pnpm check:source-size`：909 个生产文件通过
- `cargo check`：通过
- `cargo audit` + `scripts/security-gate.mjs`：18 条 advisory 全部在既有 baseline 内；
  `serde_json` 从 1.0.149 升到 1.0.157，移除 RUSTSEC-2026-0649/0650

## 三平台真实 GUI 结果

CI run：`baicie/terminal` Native GUI E2E `47804462135`。

| 平台 | e2e-12 | 整 job | 读数 |
| --- | --- | --- | --- |
| macOS 26 (arm64, WKWebView) | **PASS** | **SUCCESS** | 磁盘 4%，load 6.11 / 4.85；Memory N/A |
| Windows Server 2025 (WebView2) | **PASS** | informational FAIL（其他 PARTIAL 用例） | 内存 24% → 23%，磁盘 81%，load N/A |
| Linux Ubuntu 7.0 (WebKitGTK) | **PASS** | informational FAIL（既有 `ddq16-reconnect-settings`） | 内存 13%，磁盘 44%，load 3.28 / 2.35 |

三平台共同验证：

- 连接两台独立 sshd，两个 remote tab 均建立；
- 卡片随 active tab 切换，host 标签与采集时间归属当前 tab；
- 关闭卡片后 `card=false`、`canvas=true`、`remoteTabs=2`；
- `e2e-12` 的 `failures` 均为空。

macOS CI 的 `back` 步骤记录了一次 `Refresh failed · disconnected`，但没有把
A 的旧读数写入 B；本地 macOS 同一分支的 `back` 步骤成功采集到新时间。
这说明“迟到结果不覆盖当前主机”成立，但同一 tab 切回后的重连刷新仍有一次
平台相关波动，保留为 RC 后续跟踪项，不用 PASS 掩盖。

证据：

- macOS 本地：`docs/acceptance/assets/genui-rc12-macos-2026-12-07.{json,png}`
- macOS CI：`docs/acceptance/assets/genui-rc12-macos-ci-2026-12-07.{json,png}`
- Windows：`docs/acceptance/assets/genui-rc12-windows-2026-12-07.{json,png}`
- Linux：`docs/acceptance/assets/genui-rc12-linux-2026-12-07.{json,png}`

## 真实模型说明

资源卡是宿主本地工具探测，不经过 LLM；卡片明确显示
`Local tool result`。真实 LLM → Tool Call → SSH → GenUI 闭环仍属于后续
RC 资格项，本记录不把合成回放或模型调用当作真实读数。
