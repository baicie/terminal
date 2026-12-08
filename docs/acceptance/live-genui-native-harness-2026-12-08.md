# Live GenUI 原生 Harness 操作记录

日期：2026-12-08  
范围：真实 Provider → `inspect_server_resource` → SSH Probe → 原生 GenUI Surface

## 目的

这份记录定义 B1/B2 的可重复执行路径。它不把 Provider 单元测试、Replay 或直接
Host Tool Probe 当作 native live-model PASS。

## 前置条件

- macOS 或 Linux 本机，Node `>= 24.16`（Vault fixture 需要 `crypto.argon2Sync`）。
- 真实 OpenAI-compatible endpoint，模型支持 tool call 和流式回答。
- 测试账号允许一次只读资源诊断；不执行任意命令。
- 隔离 profile 由 `run-gui-e2e.mjs` 创建，不读取真实 `HOME`、Vault 或 SSH key。

## 环境变量

API key 只通过环境变量进入子进程，不写入仓库、命令行参数、证据或日志：

```bash
export TERMINAL_REAL_MODEL_ENDPOINT='<provider endpoint>'
export TERMINAL_REAL_MODEL_ID='<model id>'
export TERMINAL_REAL_MODEL_KEY="$(...)"   # 从受保护配置读取，禁止 echo
export GUI_E2E_LIVE_MODEL=1
```

可选：

```bash
export TERMINAL_GUI_E2E_VAULT_PASSWORD='<test-only master password>'
```

未设置时 runner 会生成一次性 Vault master password，并通过子进程环境变量
`GUI_E2E_LIVE_MODEL_VAULT_PASSWORD` 传给 spec；它不会出现在控制台或证据中。

## Seed 内容

`e2e/gui/fixtures/seed-live-model-profile.mjs` 在 app 启动前为每个 spec profile 写入：

- `ai_model_profiles` 一行 `e2e-live-model`，endpoint/model 来自环境变量；
- `secret_ref = {"kinds":["password"],"provider":"vault","version":1}`；
- `vault.json` 中 `model:e2e-live-model:1:password` 一项，使用
  `scripts/verify-install/vault-crypto.mjs` 的 Argon2id + AES-GCM 格式。

应用启动后 Vault 仍然是 locked，因此 spec 必须先导航 `/vaults`，用
`#unlock-password` 解锁，再回到 `/terminal`。这不是产品旁路。

## 执行

```bash
node scripts/run-gui-e2e.mjs \
  --spec ./specs/e2e-13-live-model-resource.live.mjs
```

普通 `run-gui-e2e.mjs` 不设置 `GUI_E2E_LIVE_MODEL=1` 时不会 seed、不会要求
模型凭据，也不会运行 `.live.mjs` spec。

## B2 断言

spec 必须从同一个 `correlationId` 观察到：

```text
provider.tool_call
  → tool.bound_owner
  → ssh.probe.start
  → ssh.probe.result
  → surface.commit
```

同时验证：

- `[data-testid="genui-live-resource"]` 可见；
- `data-snapshot-digest` 是 64 位 hex，并与 `surface.commit` 一致；
- 点击 Refresh 后 `action.refresh` 出现，`observedAt` 改变，`surface.commit`
  revision 增加；
- 第二阶段 `ai-answer` 出现；
- 关闭 AI Dock 后 terminal canvas 和 SSH remote tab 仍存在。

## 结果边界

- 没有 `TERMINAL_REAL_MODEL_*`：spec 写 `NOT_RUN`，不伪造 PASS。
- Vault 无法解锁、Provider 拒绝、Tool Call 未出现、surface 未提交：写 `FAIL`，
  保留脱敏 trace 和截图。
- 当前记录只覆盖 B1/B2。B3 的取消、A→B 迟到结果和同 tab 重连需要独立场景；
  未运行前保持 `NOT_RUN`。
- Windows WebView2 / Linux WebKitGTK 的 live-model 结果必须单独记录，不能以
  macOS 结果替代。

## 实测结果（macOS，2026-12-08）

本轮在合并 A2/A3、D1/D2 和本 Harness 的 integration 候选上执行：

| 项 | 值 |
| --- | --- |
| 平台 | macOS 26 arm64 / WKWebView |
| 候选 | `b2827cb89f92141ab2d93f564a985e536c5a772f`（integration，dirty=false） |
| runId | `gui-1796706525808-25699` |
| case | `e2e-13` |
| verdict | `PASS` |
| correlation | `live:mxe8r51f-7718caaf:ai-run-1` |
| 初始 digest | `83abd9490f35ee59cf4677f7e3abc163f4b47e73d46987051d356d69d1cc76ba` |
| 刷新 digest | `73c060a47857a163b24d0b63c4060b3ccd0c067c8478a9cfe08f25e45c24faf1` |
| 初始 observedAt | `2026/12/8 13:11:10` |
| 刷新 observedAt | `2026/12/8 13:11:12` |
| trace | `provider.tool_call → tool.bound_owner → ssh.probe.start → ssh.probe.result → surface.commit` |
| 第二阶段回答 | 出现 `[data-testid="ai-answer"]` |
| 关闭 Dock | `closed=true`、`canvas=true`、`remoteTabs=1` |

证据：

- JSON：`docs/acceptance/assets/live-genui-macos-2026-12-08.json`
- 截图：`docs/acceptance/assets/live-genui-macos-2026-12-08.png`

这次运行前半段曾因 Harness 的 Vault 入口和 Refresh 断言失败，修正为
`/vaults` 深链和“等待 `Collected` 且 observedAt 改变”后重跑通过；失败运行不计入
live PASS。

## 仍未运行

- B3 的 Probe 中取消、A→B 迟到结果、同 tab 重连原生场景仍为 `NOT_RUN`。
- Windows WebView2、Linux WebKitGTK 的 live-model 原生场景仍为 `NOT_RUN`。

## 证据脱敏

`e2e/gui/fixtures/evidence.mjs` 已覆盖：

- PEM 私钥；
- `sk_` / `sk-` token；
- `Bearer` 和 `Authorization` header；
- `password` / `secret` / `token` 键值；
- 本机 `user@host` 和 home 路径。

证据只记录 correlation id、request id、tool call id、surface id、digest、
revision、时间戳和脱敏后的 DOM 文本，不记录 key、Vault password、完整 endpoint
或请求体。
