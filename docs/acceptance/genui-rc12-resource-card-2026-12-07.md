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

## Windows / Linux

Windows WebView2 与 Linux WebKitGTK 的结果以本候选 PR 的
`Native GUI E2E` workflow 为准。若平台 runner 未产出 `e2e-12` PASS，
将按 `NOT_RUN` / `FAIL` 如实记录，不用 macOS 结果替代。

## 真实模型说明

资源卡是宿主本地工具探测，不经过 LLM；卡片明确显示
`Local tool result`。真实 LLM → Tool Call → SSH → GenUI 闭环仍属于后续
RC 资格项，本记录不把合成回放或模型调用当作真实读数。
