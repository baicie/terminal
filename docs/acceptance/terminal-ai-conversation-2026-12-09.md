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
- `docs/acceptance/assets/conversation-diagnostics-macos-2026-12-09.png`
- `docs/acceptance/assets/conversation-diagnostics-macos-2026-12-09.json`

## 门禁

- 前端：`typecheck`、变更文件 ESLint、`check-source-size` 通过。
- Rust：`cargo fmt --check`；AI 定向 `31 passed`。
- `build:budget`：initial 133.50 KB；total 807.14 / 816 KB（上限按本轮懒加载对话面板调整，已写入 `bundle-stats.mjs`）。

## 未运行 / 边界

- Windows WebView2、Linux WebKitGTK 的对话侧栏与真实模型闭环为 `NOT_RUN`。
- 真实同一会话内多轮追问只验证了「引用旧报告再采集」；模型对历史文本的理解质量未做人工评分。
- 输入预测仍为设计评审稿，未实现。
