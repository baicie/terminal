# GenUI 生命周期与 Inspector 边界修复验收

日期：2026-12-09
候选：`eec1e3dc5044315a538b525c88335248229c1c10`
基线：`20008b74c329225367657afb08ab2a18dc6332ae`

## 修复范围

- AI run 现在同时绑定 tab 与 **backend session**。同一 tab 重连到新 SSH 会话时，
  `useAiRuntime` 通过 `subscribeTerminalSessionIds` 看到 id 变化，立即 abort、
  cancel 并标记 stale；旧解释轮迟到 chunk 不再进入当前结果。
- 等待模型首轮响应时取消也会立即结束：首轮 `generate` 与 AbortSignal 竞速，
  `pump` 进入 `cancelled`，不会让 `canStartRun` 一直拒绝下一次请求。
- Inspector 诊断输出上限前移到 SSH 读取循环：`session_exec_limited` 在
  `channel.wait()` 中按 `MAX_DIAGNOSTIC_STDOUT_BYTES` 截断 stdout/stderr，
  `ExecResult.truncated` 传给上层；UTF-8 尾字符不产生替换符。
- 资源卡的 `readActive` 读取函数在 `RightPanel`、`ServerResourcePanel`、
  `LiveResourcePanel` 三层都稳定化，终端选中文字触发的 re-render 不再
  dispose/remount 已显示的卡片。
- Inspector 失败分类改读结构化 `kind`：取消、超时、session 消失分别显示
  `cancelled` / `timeout` / `disconnected`，不再全部落到 `failed`。

## 真实 macOS 回归

| 验证 | 结果 |
| --- | --- |
| e2e-13 真实 Provider → Tool → SSH → GenUI | `PASS`，runId `gui-1796791584354-30591` |
| e2e-13 correlation | `live:mxfnbl18-e96662cf:ai-run-1` |
| e2e-13 trace | `provider.tool_call → tool.bound_owner → ssh.probe.start → ssh.probe.result → surface.commit` |
| e2e-13 刷新 | `observedAt` 变化，digest 变化，answer 出现，关闭后 canvas/SSH tab 保留 |
| e2e-14 进程/日志诊断 | `PASS`，runId `gui-1796791655245-31094` |
| e2e-14 日志 | 167 条 → 112 组，`E 0 / W 0 / I 29 / D 138`，`Collected` |
| e2e-14 关闭后 | `canvas=true`、`diagnostics=false`、`remoteTabs=1` |

截图与 JSON：

- `docs/acceptance/assets/genui-lifecycle-owner-2026-12-09.png`
- `docs/acceptance/assets/genui-lifecycle-owner-2026-12-09.json`
- `docs/acceptance/assets/genui-lifecycle-logs-2026-12-09.png`
- `docs/acceptance/assets/genui-lifecycle-e2e-14-2026-12-09.json`

## 回归门禁

- 前端全量：`411 files / 3572 tests` 通过。
- Rust lib：`544 passed / 34 ignored`。
- 定向 Vitest：AI 生命周期、session 变更 wiring、资源卡稳定性、Inspector
  失败分类共 `10 files / 119 tests` 通过。
- `pnpm --filter @terminal/frontend typecheck`、变更文件 ESLint、`cargo fmt
  --check` 通过。
- source-size：926 个生产文件通过。
- `build:budget`：initial `133.04 KB`，total `796.45 KB / 800 KB`，通过。

## 未运行 / 边界

- **同一 tab 的真实 SSH 重连 + 解释轮迟到**：runner 与 wiring 已有确定性回归，
  但本轮没有在真实 WKWebView 中执行“s1 探测 → 重连 s2 → s1 解释返回”的
  端到端时序，仍为 `NOT_RUN`。
- Windows WebView2 / Linux WebKitGTK 的同一场景未运行。
- 2 KiB 单行限制仍在 JS 解析层；SSH 读取层现在先以 32 KiB 总量封顶，内存
  不再等到完整输出后才截断。
