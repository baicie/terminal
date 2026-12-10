# Terminal 对话式 AI 侧栏验收

日期：2026-12-09  
基线：`dbc677a4`（Terminal AI 生命周期修复合并后）

> 证据来源：本轮 `e2e-13` / `e2e-14` 在实现提交 `1ee0517a` 前的工作树运行，
> evidence 记录为 `2a3007ff` + dirty；两者源码内容相同，但尚未绑定合并后的
> `main`。已在 `docs/todo.md` 登记最终候选重采任务。

## 实现范围

- 右侧 `ai` 槽位改为对话壳：消息列表、常驻输入框、模型/目的地选择、工具调用折叠详情、只读报告卡、复制与追问。
- 新增 `chat` 动作；历史最多 4 轮且合计 8 KiB，选区最多 4 KiB，批准摘要覆盖实际发送字节。
- `inspect-server-resource` 轮次在显式「查看资源」时以 `current-connection-readonly` 范围开放唯一工具；解释轮强制无工具（前端与 Rust 双重校验）。
- 两次「查看资源」各自建立 turn、run 与 correlation；旧报告保留，追问引用旧采样时不再产生工具调用。
- 关闭侧栏中止活动请求并把焦点还给活动终端；切 tab 的历史按 tab 分开保存。
- 「更多操作 → 现有工具」回到原 `AiDock`，本地进程/日志诊断入口保留。
- macOS Inspector 资源探针改用 `vm_stat` + `hw.memsize` 计算 used/total，不再把内存显示为 N/A。

## 真实 macOS 验证

### e2e-13 真实模型 → 工具 → SSH → GenUI

| 项 | 值 |
| --- | --- |
| 结果 | `PASS` |
| runId | `gui-1796816672622-48911` |
| 布局 | 1200px `column` / 300px；800px `overlay` / 300px |
| 第一次采集 | correlation `live:mxg29crg-415104d1:ai-run-1`，observed `19:44:55`，内存 `75%`（6.0 / 8.0 GiB） |
| 第二次采集 | correlation `live:mxg29crg-415104d1:ai-run-2`，observed `19:45:08`，内存 `75%` |
| 报告保留 | 2 条报告；旧报告逐字保留 |
| 关闭后 | canvas=true、closed=true、remoteTabs=1、焦点回到 `xterm-helper-textarea` |

### e2e-14 本地进程 / 日志诊断

| 项 | 值 |
| --- | --- |
| 结果 | `PASS` |
| runId | `gui-1796815538075-44135` |
| 入口 | 对话壳「更多操作 → 现有工具」 |
| 进程 / 日志 | `100` 行 / 175 条日志（92 组），`Collected` |
| 关闭后 | canvas=true、diagnostics=false、remoteTabs=1 |

截图与 JSON：

- `docs/acceptance/assets/conversation-live-macos-2026-12-09.png`
- `docs/acceptance/assets/conversation-live-macos-2026-12-09.json`
- `docs/acceptance/assets/conversation-diagnostics-macos-2026-12-09.json`

## 门禁

- 前端：`typecheck`、变更文件 ESLint、`check-source-size` 通过。
- Rust：`cargo fmt --check`；AI 定向 `31 passed`。
- `build:budget`：initial 133.50 KB；total 807.14 / 816 KB（上限按本轮懒加载对话面板调整，已写入 `bundle-stats.mjs`）。

## 未运行 / 边界

- Windows WebView2、Linux WebKitGTK 的对话侧栏与真实模型闭环为 `NOT_RUN`。
- 真实同一会话内多轮追问只验证了「引用旧报告再采集」；模型对历史文本的理解质量未做人工评分。
- 输入预测仍为设计评审稿，未实现。

## 2026-12-10 复审修复

- 聊天请求把当前问题作为独立 user message；历史、采样、选区才进入 delimited data block。
- 切换模型会停止活动轮并清空历史/采样/选区；“本次发送内容”可展开，也可重新附带历史或选区。
- 活动资源 Surface 移到消息列表外，切换到“报告”只隐藏、不卸载。
- 每轮发送有独立 AbortSignal/取消票据；停止准备中的第二轮不会再发出请求。
- 标签页关闭会释放线程、runner 与 live 监听；Surface 提交失败不再显示工具成功。
- 选区按 UTF-8 码点截断；macOS `vm_stat` 空输出按“未采集”处理，不再显示 `0%`。
- `e2e-13` 新增普通文字追问断言：不得触发工具，旧报告 correlation/digest/正文必须保持不变。
- 验收 JSON 已移除开发机系统日志正文；`e2e-14` 后续只记录状态、条数、采样时间。

本轮修复的最终原生证据仍需在合并后的 `main` 上重采；上文 `e2e-13` / `e2e-14`
的 runId 仍绑定旧候选，不能作为本次修复后的原生 PASS。

## 2026-12-10 复审修复复验

### e2e-13 真实模型 → 工具 → SSH → GenUI

| 项 | 值 |
| --- | --- |
| 结果 | `PASS` |
| runId | `gui-1796874512429-11839`（source `37d69b31`，clean） |
| 布局 | 1200px `column` / 300px；800px `overlay` / 300px |
| 第一次采集 | correlation `live:mxh0p00l-c0ab1435:ai-run-1`，observed `2026/12/10 11:48:46`，内存 `70%`（5.6 / 8.0 GiB），磁盘 `/` `5%`（10.5 / 228.3 GiB），负载 `4.09` |
| 普通追问 | `PASS`：未新增 `provider.tool_call`，旧报告 correlation/digest/正文保持不变；回答为 `217.8 GiB free / 10.5 GiB used / 228.3 GiB total (5%)` |
| 第二次采集 | correlation `live:mxh0p00l-c0ab1435:ai-run-3`，observed `2026/12/10 11:48:54`，内存 `70%`（5.6 / 8.0 GiB），负载 `3.76` |
| 报告保留 | 2 条报告 |
| 关闭后 | canvas=true、closed=true、focusTerminal=true、remoteTabs=1 |

### e2e-14 本地进程 / 日志诊断

| 项 | 值 |
| --- | --- |
| 结果 | `PASS` |
| runId | `gui-1796874566875-12348`（source `37d69b31`，clean） |
| 进程 / 日志 | `100` 行 / 189 条日志（100 组），`Collected`，observed `2026/12/10 11:49:45` |
| 日志截图 | 不再归档日志视图；CI 只记录条数与状态，避免公开远端日志正文 |
| 关闭后 | canvas=true、diagnostics=false、remoteTabs=1 |

截图与 JSON：

- `docs/acceptance/assets/conversation-live-macos-2026-12-10.png`（仅 AI 侧栏，真实模型报告卡）
- `docs/acceptance/assets/conversation-live-macos-2026-12-10.json`
- `docs/acceptance/assets/conversation-diagnostics-macos-2026-12-10.json`

旧的 `conversation-diagnostics-macos-2026-12-09.png` 因包含远端主机日志正文已从公开
验收资产移除；`2026-12-09` 的 JSON 也已删除同一正文。
