# GenUI 远端日志可读性验收

日期：2026-12-08  
候选：`df8040b9101940519594f628234e363286d38cd6`  
基线：`81ef965306786a9ff5005131b6d39e87541f269f`

## 修复范围

- macOS `log show --style compact` 的 `E` / `Df` / `A` 等 token 决定级别；
  消息正文中的 `error: 0` 不再把调试行误判为 error。
- 相同 `level + process + subsystem + message` 的行合并为一条，显示首条时间
  和 `×N`；错误优先、同级别按出现次数排序，避免 49 条相同报错占满侧栏。
- 日志视图改为 11px 等宽字体、severity 左侧色条、无列表项目符号，
  并在 `22rem` 高的独立滚动窗内显示，不再把 AI Dock 拉成长墙。
- 顶部说明改为 “Remote host logs, grouped by repeated message…”，
  明确这些是远端主机日志，不是 Terminal 自身报错。

## macOS 真实 GUI

使用真实 WKWebView、真实 Tauri 二进制和真实 SSH fixture：

| 项 | 值 |
| --- | --- |
| e2e-14 | `PASS`，runId `gui-1796734893897-56402` |
| 平台 | Darwin 24.6.0 arm64，WebKit 605.1.15 |
| 日志 | 200 条，28 组去重，`E 67 / W 0 / I 0 / D 133` |
| observedAt | `2026/12/8 21:01:53` |
| 关闭后 | `canvas=true`、`diagnostics=false`、`remoteTabs=1` |
| 耗时 | `1 passing (11.2s)` |

截图：

- `docs/acceptance/assets/genui-log-digest-macos-2026-12-08.png`（AI 侧栏裁剪）
- `docs/acceptance/assets/genui-log-digest-full-macos-2026-12-08.png`（完整窗口）

## 验证

- `pnpm --filter @terminal/frontend typecheck`：通过。
- 定向 Vitest：3 个文件 / 16 项通过。
- 前端全量：409 个文件 / 3565 项通过（改动周期内）。
- `node scripts/check-source-size.mjs`：925 个生产文件通过。
- `build:budget`：initial `133.03 KB`，total `796.03 KB / 800 KB`，通过。
- 变更文件 ESLint：通过。

## 边界

- 同一候选的 CI Native GUI E2E（run `48067438037`）三平台均记录 `e2e-14 PASS`：
  - macOS：`e2e-14 PASS`；整体 job FAIL 来自既有 `rc-task04-restore*`。
  - Windows：`e2e-14 PASS`，run verdict PASS；qualification 因既有 `e2e-04` /
    `e2e-06` 声明缺口为 `PARTIAL`，job exit 1。
  - Linux：`e2e-14 PASS`；整体 job FAIL 来自既有 `ddq16-reconnect-reset`。
- 日志仍来自远端主机的固定只读 Probe；合并只改变展示，不改变采集命令或
  200 条 / 2 KiB / 32 KiB 上限。
