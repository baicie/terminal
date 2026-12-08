# Live GenUI 生命周期修复验收

日期：2026-12-08  
候选：`1e8f1fbcac5cc526db6f85bfb3c32a9fa1023ab6`

## 修复范围

- Tool 执行前校验批准时的 host/tab/backend session；同一标签页重连后旧请求
  不会探测新 SSH 会话，返回 `stale-owner`。
- 标签页切换会 abort 当前 Probe，并把运行器从 `running` 推到终态；后续诊断
  不再被旧的 single-flight run 卡住。
- 解释轮返回 `sent:true + failure` 或没有终态事件时，运行器进入 `failed`，
  不再停留在 `running`/`streaming`。
- Rust Inspector 对 diagnostic stdout 做 32 KiB UTF-8 安全截断；前端仍保留
  100 进程行 / 200 日志条 / 单行 2 KiB / 总量 32 KiB 上限。
- `e2e-13` 的合法跳过写入 `extra.reason`，汇总器保持 `NOT_RUN` 而不是 `FAIL`。
- `e2e-14` 只有等诊断进入 `Collected` 且真实行/条目出现后才成功；超时不再
  以部分 DOM 状态写 PASS。

## 真实 macOS 回归

使用真实 Provider `deepseek-v4.1-flash` 和真实 SSH fixture：

| 项 | 值 |
| --- | --- |
| e2e-13 | `PASS`，runId `gui-1796723915229-12821` |
| correlation | `live:mxej17ao-c6cb8dc2:ai-run-1` |
| trace | `provider.tool_call → tool.bound_owner → ssh.probe.start → ssh.probe.result → surface.commit` |
| 初始 digest | `3a5ba93ad0edd79e34701774a344f9c619eb2673f36e06965903f06a66874e0d` |
| 刷新 digest | `520a3424d018e117a33ba8025bbdd2f62fefd4c73347cb3d7403653d2139dad1` |
| observedAt | `2026/12/8 17:58:51 → 17:58:53` |
| e2e-14 | `PASS`，runId `gui-1796723871566-12125` |
| 进程 / 日志 | `100` 行 / `200` 条，均为 `Collected` |
| 关闭后 | `canvas=true`、`diagnostics=false`、`remoteTabs=1` |

截图与精简证据：

- `docs/acceptance/assets/live-genui-lifecycle-macos-2026-12-08.png`
- `docs/acceptance/assets/live-genui-lifecycle-processes-macos-2026-12-08.png`
- `docs/acceptance/assets/live-genui-lifecycle-logs-macos-2026-12-08.png`
- `docs/acceptance/assets/live-genui-lifecycle-macos-2026-12-08.json`

## 验证

- 前端全量：`409 files / 3563 tests` 通过。
- Rust AI：`65 passed / 5 ignored`；Inspector：`8 passed`。
- `pnpm typecheck`、`pnpm lint`、`pnpm check:source-size`（924 文件）通过。
- `build:budget`：initial `132.64 KB`，total `794.60 KB / 800 KB`。
- 未运行：B3 跨主机取消/重连的原生 live 场景，Windows/Linux live-model。
