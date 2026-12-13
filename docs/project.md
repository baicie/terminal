# Terminal 项目文档

> 本文档记录项目的完整结构、实现状态和待办事项

---

## 目录

- [当前进度与当前目标](#当前进度与当前目标) - 最近一次开发快照与后续验证边界
- [项目结构](#项目结构) - 完整代码结构
- [实现状态](#实现状态) - 功能实现进度
- [待办事项](#待办事项) - 未来开发计划
- [问题追踪](#问题追踪) - 已知问题列表

---

## 当前进度与当前目标

2026-12-03，基线 `main@f0bdfb04`。Phase VI 已交付内部 RC；正式资格以 [Phase VI 验收报告](design/terminal-next/57-phase-vi-release-delivery.md) 中绑定候选的记录为准。当前工作转入完整蓝图实施设计，交接范围覆盖终端工作台、日志、凭据、扩展和可选智能。

本轮 ds4.1-f 实施状态见 [Terminal Next 实施进度](design/terminal-next/63-implementation-progress-2026-12-03.md)。Phase VII 详细落地、上一批次复审、修复后进度和实现 1 复审分别见 [64](design/terminal-next/64-phase-vii-detailed-design.md)、[65](design/terminal-next/65-previous-batch-implementation-review.md)、[66](design/terminal-next/66-phase-vii-implementation-progress.md) 与 [67](design/terminal-next/67-implementation-1-review.md)。正式 qualification 当前仍为旧 fingerprint 绑定的 `STALE`，不得把本机当前源码报告替代为正式 CI evidence。

| 项目 | 当前入口 |
| --- | --- |
| 产品与架构 | [Terminal Next 统一设计](design/terminal-next/README.md) |
| 实施状态与设计基线 | [现有生产入口、待补行为与决策](design/terminal-next/58-implementation-handoff.md) |
| 实现顺序 | [Phase VII 详细落地](design/terminal-next/64-phase-vii-detailed-design.md) → [上批次复审](design/terminal-next/65-previous-batch-implementation-review.md) → [Phase VII 实施进度](design/terminal-next/66-phase-vii-implementation-progress.md) → [实现 1 复审](design/terminal-next/67-implementation-1-review.md) → [ds4.1-f 任务与验收](design/terminal-next/62-delivery-plan.md) |
| 最近候选 | 正式矩阵 27/33；8 小时运行、Windows 安装升级、安装器身份、签名与两项人工验收仍需取证 |

### AI Provider Core P0（2026-12-11）

状态为 **IMPLEMENTED P0**。实现覆盖 [68 · AI Provider Core 详细设计](design/terminal-next/68-ai-provider-core-detailed-design.md) 与 [69 · ADR](design/terminal-next/69-adr-ai-provider-core.md) 的 P0 切片：

- SQLite 新增 `ai_provider_instances`、`ai_model_catalog`、`ai_model_profiles_v2`，启动时从旧 `ai_model_profiles` 做幂等 additive backfill；旧行和 CredentialRef 保留。
- Rust 新增 preset/catalog/credential/provider 原语，`profile` 优先读取 v2 并回退旧表；`ai_provider_test` 是无终端上下文的独立连接测试。
- 设置页改为 Provider 实例 → 模型目录 → 模型配置三层，API Key 仍只写入 Vault；`useAiRuntime` 消费 v2 runtime profile。
- 模型目录能力摘要、`off/minimal/low/medium/high/xhigh` 思考等级和 Rust `reasoning_effort` 映射已接通；不支持的能力在发请求前拒绝，实际等级通过运行事件回传。
- 设置页支持用户主动调用 OpenAI-compatible `/models` 发现模型；AI 对话把一次 turn 投影为 Model → Tool → Card → Answer 步骤时间线。
- P1/P2（动态模型发现/probe、Anthropic、OpenAI Responses、OAuth、多账号、Gateway）仍未实现，不得由本状态推导为已验收。

### 历史快照（以下记录按原日期解读）

> 快照日期：2026-11-16；事实基线：`main=5f248631e6fff10e824de34cd73b2291fc8ab416`；远端：`https://github.com/baicie/terminal.git`。
>
> Terminal Next 唯一产品与工程设计入口是 [`docs/design/terminal-next/README.md`](design/terminal-next/README.md)。本文件继续记录项目结构、实现状态和历史验收，不复制新的 UX 规范。后文旧 Phase/Release 段落是带日期的历史快照；当前证据、权限和源码计数以 canonical 现状审计及对应 CI/evidence 文件为准。

| 项目 | 状态 |
| --- | --- |
| 当前目标 | 🔄 以现有 UX-1 工作台和可靠性底座为事实基础，完成当前 HEAD 的 Native GUI/IME/跨平台证据，并按 Terminal Next 统一设计推进 UX-2a；UX-2b/UX-3/UX-4 仍为独立设计阶段 |
| 当前进度 | 当前 main 已合入 UX-1a/b/c、F0、SFTP 生命周期与真实产品 E2E、Vault 读取审计、升级恢复和 CI/Release Qualification。主线 CI `43814394847` 与 Upgrade E2E `43814394934` 成功；最近 Native GUI E2E 成功 SHA 为 `71542f5`，不能替代当前 HEAD 的 GUI 证据。Windows 完整升级、Linux AppImage stock、正式签名/公证、Identifier 迁移、物理键盘/IME 等仍按证据等级单独记录。 |
| 设计治理 | ✅ 统一 Terminal Next 规格见 [`docs/design/terminal-next/README.md`](design/terminal-next/README.md)，旧 Draft 已归档；真实安全、迁移、CI、发布和 GUI 证据保留在原目录 |
| 下一验证目标 | 当前 HEAD Native GUI/窗口/DPI/IME/物理输入矩阵；UX-2a 连接时保存、Vault 状态、清除/切换认证；不把 AI、系统 Keychain 或正式 Updater 提前写成已完成 |

> Terminal Next 复审补充：当前 Core 每个 SplitGroup 为双 Pane；自然 EOF/远端断开到 SFTP removal listener、重复 `sftp_connect`、hysteresis 双向恢复、损坏 CredentialRef 清除和 GUI SFTP profile 隔离仍按 canonical 规格列为待修/待测，不因历史 Phase 段落中的“生命周期完成”而提前标成 PASS。

> 2026-10-28：Phase 6.103 把前端 Vitest 并行度固定为 4 个 worker（Issue #131），避免 jsdom worker 抢占 CPU 让 1 秒异步查询窗口在并行全量运行时偶发超时，不改用例超时与断言。本轮 `pnpm verify` 自动化分组全绿：前端 126 文件/1142 项、Team Server 25 文件/103 项、Rust 221 单测 + 3 集成测试、Node 脚本 205 项、550 个生产文件行数门禁与 bundle budget（initial gzip 129.55 KB、total gzip 553.15 KB）。当前 release binary 已按源码构建，但 evidence gate 仍有 9 项失败：4 份 debug 证据仍记历史源码指纹 `de8e49cb…`（当前工作树 `534405ec…`）、cold-start/release 缺 3 次 terminal marker、SSH 矩阵 case 集合不完整，以及 release 证据记录的旧 hash 与当前 binary 不一致；解锁 macOS 后按当前源码重采。

> 2026-10-30：Phase 6.107 收口。**六份实机证据改由 GitHub macOS runner 产出**（run `41077965521`，指纹 `99b0879d…`）：debug 冷启动 7207/4105/3740 ms、release 10 秒 gate 3691/3309/3548 ms、debug 认证矩阵 11/11、release 8/8、shell 交互本地 14 + 真实 SSH 7，本机不再弹窗采集、锁屏也不影响。门禁绑定 `evidence-manifest.json`（fingerprint / debugSha / releaseSha / runId）而非本机磁盘二进制，原始日志 gzip 后随证据入库。`password` / `password-reconnect` 因托管 runner 无 Docker、原生 fixture 认证后不开 channel（Issue #144）而暂不进 macOS 契约，改由 Linux 容器矩阵覆盖；Linux/Windows 两个 job 的环境性抖动见 Issue #145。
>
> 2026-10-29：Phase 6.105 收口。解锁窗口内一次整跑 release 10-case 认证矩阵 **10/10** 全绿（key/key-reconnect/password/password-reconnect/agent/agent-reconnect/cert/cert-reconnect/jump/jump-reconnect，首连 775–4214 ms，每 case 10–11 个唯一 session），证据落盘后 `check-verification-evidence.mjs` 由「2 项失败」转为 **passed for 6 current evidence file(s)**，`pnpm verify` 全绿。此前两次该矩阵失败已确认是锁屏所致（前台恒为 `loginwindow`，runner 的 frontmost 断言必败）。剩余仅人工项目：物理键盘 30 轮重叠输入、中文 IME、Option/dead key、真实合盖唤醒与网络切换、Windows Agent/Pageant/ConPTY、Linux 桌面 PTY 与串口硬件（见 `docs/manual-acceptance-checklist.md`）。

> 2026-10-28（实机重采）：Phase 6.105 按新写入的 runbook 顺序在解锁的桌面上重采证据——先冻结源码、再用 `VITE_TERMINAL_SMOKE_BUILD=1` 重建两个插桩产物并固定 debug 复核哈希，然后才跑采集。debug 侧五项全绿（冷启动 6654/2127/1225 ms、远程 prompt 4575 ms、SSH 13/13、shell 14/14 + SSH 7/7），release 冷启动 1827/1319/1421 ms；release 的 10-case SSH 矩阵两次都被桌面焦点争用打断（frontmost 断言失败、失败用例 heartbeat 为 hidden），未写成证据。

> 2026-10-28（审计修复）：Phase 6.104 依据两条只读审计链路复核出 2 个真实缺陷并修复——workspace 恢复兜底路径不再武装第二个 debounce timer（Issue #132），host-wake 漂移判定只在可见窗口执行、隐藏窗口被节流的后台轮询不再误判为唤醒（Issue #133）。另有 3 条设计项（唤醒无冷却、host-key 探测不可取消、journal 每次变更同步写）与 2 条经核对属既有设计行为的疑似缺陷（Issue #137/#138）已记录并说明处置，未改产品语义。桌面未解锁，实机证据仍待重采。

> 2026-10-22：Phase 6.99/6.100 为 normal App 与显式 smoke/probe root loader 增加可取消 deadline，超时先显示带 Retry 的同步兜底，旧 attempt 的迟到模块不会覆盖重试结果；重复点击旧 Retry 不会使正在运行的 attempt 失效。移动端核心工具栏改为同步加载，避免懒加载占位遮蔽菜单。Node 24 bootstrap/移动工具栏定向测试 17/17、前端全量 126 文件/1139 项、typecheck、lint、生产 bundle budget 通过；当时源码指纹为 `0a0010a5…`，实机证据仍待解锁 macOS 后重采。

> 2026-10-24：Phase 6.102 将 macOS 原生红绿灯放在 `x: 16, y: 16`，桌面和窄屏工具栏首帧同步预留 80px 安全区；顶栏改用 Tauri `data-tauri-drag-region="deep"`，让内部空白区可拖动，同时保留按钮点击隔离，并通过 Tauri 官方运行时检测避免浏览器预览留白。TopToolbar 测试 6/6、typecheck、ESLint、Prettier、Tauri 配置解析通过。macOS 仍锁屏，原生按钮与拖拽区目视确认待完成。

> 2026-10-16：shell probe 的单用例入口现在会在构建 Tauri 前拒绝 Windows dialect 不支持的 case，避免参数错误被延迟成探针超时；Node 回归与前端协议门禁通过。

> 2026-10-16：real-machine run `38819241300` 在 Windows hosted runner 上通过 PowerShell/cmd ConPTY shell 矩阵，在 macOS hosted runner 上通过 SSH、shell、remote prompt 与 WKWebView checkpoint；Linux 的 bash/zsh shell 及 SSH/password smoke 已通过。Linux workflow 已移除尚无独立 dialect 的 fish 全集请求，fish、Windows OpenSSH/Pageant 与串口硬件仍按实机清单验收。

> 2026-10-16：Vim shell probe 现在按 1/2/3/4 秒发送编辑输入，并在 5 秒后才发送 shell 侧验证命令，回归断言确保验证命令晚于最后一个编辑按键；`waitForTerminalSmokeFrame` 已拆为独立模块，debug 证据更新为 binary `9c3948b0…` / source `6e597e22…`。

> 2026-10-17：shell probe 不再把 fish/sh 的 POSIX 命令误标为可执行 dialect；显式请求会在构建或启动前报告缺少 dialect，避免超时结果被误读为 shell 交互失败。fish/sh 的产品终端仍可启动，独立探针 dialect 与实机矩阵继续待实现。

> 2026-10-17：认证阶段的网络超时、连接重置和路由不可达会沿用远程会话的自动重连预算；凭据拒绝、host key 和密钥解析失败仍立即停在错误状态，不会反复尝试。

> 2026-10-17：Windows Agent 登录将空白 `SSH_AUTH_SOCK` 视为未配置，继续回退到默认 OpenSSH named pipe 与 Pageant；真实 Agent 服务和权限仍需 Windows 实机验收。

> 2026-10-17：本地 PTY 按跨平台 basename 识别 Windows 绝对路径的 PowerShell/pwsh，并继续追加 `-NoLogo`；真实 Windows ConPTY 的 prompt 时序仍需验收。

> 2026-10-17：WKWebView 输入去重 marker 改为带 1 秒单调时钟 TTL 的 bounded FIFO，并在 composition/paste/non-text input 边界清理；重叠、过期、IME commit、paste 路径增加自动化覆盖，物理键盘验收仍待完成。

> 2026-10-21：cold-start stopwatch 在 AX/marker 异步探针完成后重新检查单调 deadline，并复用同一时间点生成耗时；新增跨越 timeout 但 timeout timer 尚未调度的回归，避免 `ok: true` 与超预算耗时同时出现。

> 2026-10-21：`@baicie/xterm@0.1.7` patch 现在只对已识别的 macOS Option-as-Meta 普通字符阻止 WKWebView 默认文本输入，避免 `ESC+f` 后混入布局字符；Dead key、Process、229 和 active composition 继续走原生路径。patch 已重新生成并通过 pnpm 重放，真实 Option/dead key 与中文 IME 仍需解锁 macOS 后人工验收。

> 2026-10-21：workspace 恢复超时会取消 host 查询；host store 现在在取消时立即清除当前请求的 `loading` 状态，并用 generation 守卫保护更新中的新查询。全自动门禁通过，旧 macOS 实机证据仍需按当前源码重采。
>
> 2026-10-21：host-wake SSH smoke 用例超时/取消时会把 `AbortSignal` 传给控制文件等待，取消后及时清理 fixture，避免后台 sshd 和后续矩阵用例重叠；新增 runner 回归通过。

> 2026-10-22：host-key direct/jump 预检和首次 SSH session create 现在共享一条前端单调 10 秒预算；每次 probe、瞬时重试和 Jump Host 串行阶段都重新计算剩余毫秒数，Rust 端继续受 8 秒预检与 9 秒建连上限约束。用户处理 TOFU 或手动 Retry 后开启新的尝试预算，自动重连不复用首连预算。跨进程传递使用相对毫秒并预留 100ms IPC/render margin，因此这是有界启动预算，不宣称跨进程时钟的硬实时 SLA；macOS 网络切换和完整 SSH 矩阵仍需解锁后按当前源码重采。

> 2026-10-22：首次 SSH session create 若在共享 10 秒启动预算耗尽后才返回，前端会退休输出/lifecycle 缓冲并关闭迟到 session，不发布 `connected`；remote 迟到结果会转入独立预算的自动重连并可建立新 session。剩余毫秒在 IPC 前向下取整以满足 Rust `u64` 契约。定向回归、会话管理/重连/唤醒恢复测试通过。launcher 已增加五种 SSH IPC timeout 传递回归。源码指纹更新为 `c82d4c4b…`，实机证据仍待解锁 macOS 后重采。

> 2026-10-22：启动失败界面先同步显示错误和 Retry，再异步加载完整错误组件；bootstrap 每次 attempt 通过 guarded root 检查 dispose/代际，专用 probe root 也受同一 deadline/AbortSignal 约束；SSH cancellation waiter 先注册 Tokio `Notified` 再读取取消标志，避免丢失并发 `notify_waiters()`。loader 拒绝、重复 Retry、永久 pending smoke root 和取消竞态回归通过；前端全量 126 文件/1139 项、脚本 205 项、Rust 221 单测 + 3 集成、Clippy 和生产构建通过。Phase 6.101 时源码指纹为 `0a0010a5…`，macOS 当前仍锁屏，严格 terminal/SSH/host-wake 与人工输入证据待重采。

> 2026-10-17：首连 outage SSH fixture 新增 sshd 完全停止的 ready checkpoint，runner 在启动应用前等待该点，避免 outage case 偶尔没有真正覆盖首连不可达状态。

> 2026-10-18 Phase 6.81：同一 `08ba7338…` binary 三项 outage 复跑均超时，wake IPC 事件只到 6673ms。为隔离 Issue #113，smoke 新增独立 loopback renderer heartbeat，每秒及 visibility/focus 变化上报 renderer 时钟、焦点与可见性；fallback 自清和 reporter 失败也保留诊断。最终源码 binary `0b994b72…` 的 wake 复验在 macOS 前台状态不稳定时失败，heartbeat 只能证明 renderer 曾上报 hidden 状态，尚待目标窗口真正可见且获得焦点后的 WKWebView 复验；AppKit frontmost helper 已增加目标进程登记竞态重试，但既有 13-case、启动与 shell 证据仍不代表当前 dirty worktree。

> 2026-10-19 Phase 6.82：产品 `useTerminalHostWake` 增加 15 秒 wall-clock 漂移检测，并监听 `pageshow`/`document.resume`，覆盖合盖后 WKWebView 不产生 visibility/focus/online 事件的恢复路径；hook 定向测试 6/6 通过。真实睡眠、网络切换与当前源码完整证据仍待解锁后的 macOS 实机复验。

> 2026-10-17：host-wake smoke fallback 每 5 秒记录一次 timer heartbeat，并标记共享 checkpoint 请求仍在途的状态；触发后立即停止 interval，避免重复上报。当前 instrumented binary `08ba7338…` 的 wake case 有一次约 57 秒无 timer 事件、64 秒恢复发布 checkpoint，随后同 binary 重跑约 21.5 秒通过。renderer heartbeat 的周期上报走独立 loopback `fetch`，只有初始配置 `invoke` 与 host-wake 共享 Tauri IPC；因此 heartbeat 与 checkpoint 的时间差可区分 renderer/timer 停顿和后续 IPC/命令路径停顿，但仍需在解锁的 WKWebView 上复验；完整 13-case 与启动证据仍需按当前源码重采。

> 2026-10-16：远程 prompt cold-start 只依赖 SSH/终端 marker 时不再编译 macOS AX helper；Linux hosted runner 的 WebKitGTK 首次进程启动使用 30 秒观测窗口并记录真实耗时，避免把测量工具的 AX 编译或平台启动抖动误报为终端协议失败。

> 2026-10-16：Linux hosted runner 的 shell probe 在用例通过后可能仍有 WebKitGTK/Mesa shader-cache 子进程迟写临时 `HOME`；清理现在使用有界递归重试，避免 `ENOTEMPTY` 把成功的 PTY 用例标成失败。

> 2026-10-14：跨平台 CI 不再遗漏 Windows 命令语言。`real-machine-matrix.yml` 新增 `windows-shell-matrix` job，在 `windows-latest` 原生 runner 上用真实 ConPTY 执行 PowerShell 与 cmd 的 shell 交互 dialect——这两种 dialect 按 Windows 命令语法单独编写，在 macOS/Linux runner 上无法解析，此前完全没有执行路径。shell 探针的 `--shells` 同时接入 `SUPPORTED_WINDOWS_SHELLS`，dialect 未声明的用例 fail-fast。Windows OpenSSH 服务、Pageant 与串口硬件依旧属于 Issue #21/#22/#39 的实机项，hosted runner 无法覆盖。

> 2026-10-13 验证补充（历史构建）：instrumented debug binary `8f097da8…` 的冷启动三次范围为 3676–4503ms，最新重跑为 3676ms；远程 prompt round-trip 三次范围为 1493–5647ms，最新重跑为 1493ms；真实 SSH 矩阵 12/12 全绿，包含 20 秒 host-wake outage（`hostWakeSynthesized=true`）；shell `cat-eof`、readline history、Tab 三 case 为 333/246/406ms。矩阵 runner 的 case 超时会传播 AbortSignal，停止 smoke app、取消重连轮询并等待 fixture 有界清理后再进入下一 case。该构建对应 source fingerprint `9cb3125b…`，不作为当前证据；当前证据见下一条。人工键盘/IME 与跨平台实机仍待验收。
> 2026-10-13 最终生命周期复验（历史构建）：instrumented debug binary `8b360d3d…` 的本地冷启动三次为 6054/5824/5570ms，远程 prompt marker 为 4152ms，对应 source fingerprint `03c6fc6d…`；该记录仅保留历史上下文，当前证据以顶部 `4368d6c8…` / `de8e49cb…` 为准。人工键盘/IME、睡眠/网络切换与 Windows/串口实机仍待验收。

终端工作台方案见 [`docs/plans/terminal-workbench-rebuild.md`](plans/terminal-workbench-rebuild.md)，可靠性规格见 [`docs/plans/terminal-reliability-rebuild.md`](plans/terminal-reliability-rebuild.md)；当前完成项见 [`docs/todo.md`](todo.md) Phase 6.27/6.28/6.29/6.30/6.31/6.32/6.33/6.52/6.53，安全修复与验证边界见 [`docs/issue.md`](issue.md) Issue #48/#51/#57/#58/#59/#60/#61/#62/#63/#76。当前工作树 SSH 矩阵记录见 [`2026-10-11-macos-ssh-matrix-current.json`](verification/2026-10-11-macos-ssh-matrix-current.json)，历史复跑见 [`2026-10-11-macos-ssh-matrix-rerun.json`](verification/2026-10-11-macos-ssh-matrix-rerun.json)，历史基线见 [`2026-10-10-macos-ssh-matrix.json`](verification/2026-10-10-macos-ssh-matrix.json)，本地初次/重连 smoke 记录见 [`2026-10-10-macos-terminal-smoke.json`](verification/2026-10-10-macos-terminal-smoke.json) 与 [`2026-10-10-macos-terminal-reconnect-smoke.json`](verification/2026-10-10-macos-terminal-reconnect-smoke.json)；最新远程 prompt marker 记录见 [`2026-10-11-macos-remote-shell-prompt-rerun.json`](verification/2026-10-11-macos-remote-shell-prompt-rerun.json)，当前 shell 交互记录见 [`2026-10-11-macos-shell-interaction-current.json`](verification/2026-10-11-macos-shell-interaction-current.json)，release 冷启动复验见 [`2026-10-13-macos-release-cold-start-rerun.json`](verification/2026-10-13-macos-release-cold-start-rerun.json)，旧 shell 二进制历史记录见 [`2026-10-11-macos-shell-interaction-probe.json`](verification/2026-10-11-macos-shell-interaction-probe.json)，cold-start 旧 AX 观测、严格 stopwatch 锁屏阻塞记录、远程 command-ready、raw-input 通过记录及早期阻塞记录分别见 [`2026-10-09-macos-cold-start.json`](verification/2026-10-09-macos-cold-start.json)、[`2026-10-10-macos-cold-start-blocked.json`](verification/2026-10-10-macos-cold-start-blocked.json)、[`2026-10-10-macos-remote-cold-start.json`](verification/2026-10-10-macos-remote-cold-start.json)、[`2026-10-10-macos-raw-input.json`](verification/2026-10-10-macos-raw-input.json) 和 [`2026-10-10-macos-raw-input-blocked.json`](verification/2026-10-10-macos-raw-input-blocked.json)。

---

## 项目结构

```text
terminal/
├── packages/
│   ├── frontend/                 # React 19、Vite、Zustand、shadcn/ui
│   └── team-server/              # NestJS、Prisma、PostgreSQL
├── src-tauri/                    # Tauri 2、Rust、russh
│   └── icons/                    # 应用图标；由 scripts/generate-icon.py 生成源图后 tauri icon 产出
├── scripts/                      # 发布与源码规模门禁、图标生成
├── docs/                         # 项目、问题、待办、UI 与发布文档
├── package.json                  # pnpm workspace 根脚本
└── pnpm-lock.yaml
```

---

## `packages/frontend/src/` 前端结构

```text
src/
├── components/                   # 通用与 shadcn/ui 组件
├── features/terminal/            # xterm、终端容器、会话服务与类型
├── hooks/                        # React hooks 与终端数据流
├── layout/                       # 主布局与标签页
├── locales/                      # en / fr / cn
├── router/                       # React Router
├── service/                      # SSH、SQLite、同步与 Team API
├── store/                        # Zustand stores
├── types/                        # 公共 TypeScript 类型
└── view/                         # Hosts、SFTP、Vaults、Teams 等视图
```

---

## `src-tauri/` Rust 后端结构

```text
src-tauri/
├── src/
│   ├── main.rs                    # 二进制入口
│   ├── lib.rs                     # 命令与插件注册
│   ├── commands.rs                # 会话命令
│   ├── session/                   # SSH、本地 PTY、连接池与类型
│   ├── sftp.rs                    # SFTP
│   ├── serial.rs                  # 串口
│   └── port_forward.rs            # 端口转发
├── Cargo.toml
├── tauri.conf.json
└── capabilities/
```

### Rust 核心命令

| 命令                  | 功能             | 状态                   |
| --------------------- | ---------------- | ---------------------- |
| `session_create_ssh_password` | SSH 密码连接 | ✅ 已实现 |
| `session_create_ssh_key` | SSH 密钥连接 | ✅ 已实现 |
| `session_create_ssh_agent` | SSH Agent 登录 | ✅ 已实现；Windows/Pageant 待实机 |
| `session_create_ssh_cert` | SSH 证书直连 | ✅ 已实现 |
| `session_create_ssh_jump` | Jump Host | ✅ password/key/agent/cert 已接线；真实服务待验证 |
| `session_create_local` | 本地终端 | ✅ 已实现 |
| `session_write` | 会话写入 | ✅ 已实现 |
| `session_resize` | 调整终端大小 | ✅ 本地 PTY resize；SSH RFC 4254 `window-change` |
| `session_close` | 关闭会话 | ✅ 已实现 |
| `session_exec` | 执行单条命令 | ✅ 已实现 |
| `sftp_connect`        | 初始化 SFTP 会话 | ✅ 新增 (2026-03-19)   |
| `sftp_list`           | SFTP 列出目录    | ✅ 已实现              |
| `sftp_upload`         | SFTP 上传        | ✅ 已实现              |
| `sftp_download`       | SFTP 下载        | ✅ 已实现              |
| `sftp_mkdir`          | SFTP 创建目录    | ✅ 已实现              |
| `sftp_delete`         | SFTP 删除        | ✅ 已实现              |
| `sftp_rename`         | SFTP 重命名      | ✅ 已实现              |
| `port_forward_start`  | 启动端口转发     | ✅ 新增 (2026-03-19)   |
| `port_forward_stop`   | 停止端口转发     | ✅ 新增 (2026-03-19)   |
| `port_forward_list`   | 列出活动转发     | ✅ 新增 (2026-03-19)   |
| `serial_list`         | 列出可用串口     | ✅ 新增 (2026-03-20)   |
| `serial_baud_rates`   | 获取常用波特率   | ✅ 新增 (2026-03-20)   |
| `serial_connect`      | 连接串口         | ✅ 新增 (2026-03-20)   |
| `serial_write`        | 写入串口         | ✅ 新增 (2026-03-20)   |
| `serial_write_raw`    | 原始写入串口     | ✅ 新增 (2026-03-20)   |
| `serial_is_connected` | 检查串口连接状态 | ✅ 新增 (2026-03-20)   |
| `serial_disconnect`   | 断开串口         | ✅ 新增 (2026-03-20)   |

---

## 实现状态

### Terminal Next ds4.1-f 实施 🔄 进行中

基线 `main@f0bdfb04`，任务表见 [62](design/terminal-next/62-delivery-plan.md)，逐项证据见 [63](design/terminal-next/63-implementation-progress-2026-12-03.md)。

| 能力线 | 当前状态 |
| --- | --- |
| Logs L1–L4 | ✅ keyset 分页、四来源、Session 显式只读、虚拟列表/Follow、详情/复制/固定快照导出、Rust 原子文件导出 |
| Workspace W1–W4 | 🟡 旧候选 fingerprint `e3afa319…` 的 W1 e2e-02 5/5、e2e-03、e2e-10 与 W4 26 图可作为诊断，但源码已更新到 `659f1b3d…`，必须整轮重采后才能恢复候选 PASS。新资格规则拒绝把 12 个独立单 spec invocation 拼成一次资格；Windows/Linux GUI 与缩放仍在 D2 外部验证；W2/W3 已完成 |
| Credentials C1–C8 | ✅ 试连（真实 GUI Test Connection PASS）、macOS 隔离 Keychain（roundtrip/reopen/锁定拒绝/解锁恢复）PASS、共享 CredentialRef、迁移 journal、macOS/Windows/Linux 适配器、Host/Key/Model/Jump 的 Rust 消费链与双向迁移、导入冲突/备份恢复/降级拒绝 |
| Extensions X1–X2 | ✅ Snippet 链路回归；扩展上下文边界审计，无通用 SQL/FS/Secret/PTY IPC |
| AI A1–A3 | ✅ 可编辑审批、真 SHA-256 + destination/action 绑定、四类动作/取消/重试/Snippet 保存/feature-off |
| Inspector I1–I2 | ✅ 固定 probe 意图、面板来源/缺项、Windows 远端固定采样代码；真实 Windows 远端未运行 |
| D1 兼容矩阵 | 🟡 自动化覆盖通过，旧库升级 harness 4/4 PASS、当前源码单实例 4 场景 PASS；**macOS 本机 dev.1→当前源码正常/降级/corrupt/read-only 四场景 PASS**：B `0.0.1-dev.9-local`，binary `638c1439…`、DMG `bd6febb7…`，四份报告的 manifest/二进制绑定一致（证据 `docs/verification/2026-12-04-macos-upgrade-current/`）；qualification evidence 旧指纹、候选 hosted-runner 复跑与 Linux/Windows 安装/签名未闭合 |
| D2/D3 候选与签名 | 🟡/⛔ 旧候选 fingerprint `e3afa319…` 的本机 GUI/W4、第一终端 n=20（median 1.458 s、p95 2.660 s、max 3.068 s）与 100 轮 RSS 只能作为旧诊断；67 的 F-01～F-04 已修复，源码 fingerprint 变为 `659f1b3d…`，尚未重采整轮 GUI/冷启动证据。三平台候选冻结、Windows/Linux GUI、缩放与真人试用未运行；签名/公证/updater 缺外部身份 |

当前门禁（修复后）：`pnpm typecheck`、`pnpm lint`、source-size（898 文件）、`build:budget`（initial 132.55/240 KB、total 709.12/712 KB）、脚本与 GUI fixture 1363 项（1354 pass / 9 skipped / 0 fail）、全量前端 394 文件/3487 项、全量 Rust 665 lib + 6 integration（34 ignored，`pnpm verify:rust`）通过。源码 fingerprint 为 `659f1b3d…`；旧 `e3afa319…` 的 GUI/W4/冷启动证据不能继续引用。旧 GUI artifacts 的 12 个 case 来自 12 个独立单 spec `runId`，新 qualification 正确返回 `FAIL` 与退出码 1，需整轮 suite 重采。Windows/Linux GUI、缩放下限、系统凭据、签名/公证/updater、8h soak 与七天试用仍为 NOT_RUN/BLOCKED_EXTERNAL。

### Phase 1 - MVP ✅ 已完成

| 功能                | 前端 | 后端 | 说明                                 |
| ------------------- | ---- | ---- | ------------------------------------ |
| SSH 密码连接        | ✅   | ✅   | russh 实现                           |
| SSH 密钥认证        | ✅   | ✅   | russh-keys 实现 (2026-03-19)         |
| 终端模拟 (xterm.js) | ✅   | ✅   | FitAddon, SearchAddon, WebLinksAddon |
| 多标签页            | ✅   | -    | AppStore 管理                        |
| 主机保存 (SQLite)   | ✅   | ✅   | hosts 表                             |
| 组管理              | ✅   | ✅   | 支持嵌套组                           |
| 收藏夹              | ✅   | ✅   | isFavorite 字段                      |
| 本地终端            | ✅   | ✅   | portable-pty                         |

### Phase 2 - 核心功能 ✅ 已完成

| 功能          | 前端 | 后端 | 说明                                   |
| ------------- | ---- | ---- | -------------------------------------- |
| SFTP 文件传输 | ✅   | ✅   | russh-sftp 实现 (2026-03-19)           |
| 端口转发      | ✅   | ⚠️   | UI 完成，后端基础实现 (2026-03-19)     |
| ssh_resize    | ✅   | ✅   | 本地 PTY resize；SSH 使用 RFC 4254 `window-change` |
| 命令历史      | ✅   | ✅   | SQLite 存储                            |
| Snippet       | ✅   | ✅   | 完整实现                               |
| 分屏模式      | ✅   | ✅   | 水平/垂直分屏                          |

### Phase 3 - 高级功能 ✅ 代码完成，实机待验证

> Agent forwarding 与 Jump Host certificate 已完成自动化代码验收；真实 SSH 服务和跨平台行为仍按发布矩阵验证。

| 功能               | 状态                   |
| ------------------ | ---------------------- |
| Agent 转发         | ✅ 独立 opt-in 设置、显式请求、handler 授权、连接池隔离与团队导入安全边界已实现；待实机 |
| 主机链 (Jump Host) | ✅ 主终端入口与 SQLite 已接线；跳板端和目标端支持 password/key/agent/cert；待 Windows/Linux 实机验证 |
| Vault 加密存储     | ✅ 已实现 (2026-03-19) |
| 命令面板           | ✅ 已实现 (2026-03-19) |
| 多工作区           | ✅ 已实现 (2026-03-19) |
| 跨设备同步         | ✅ 已实现 (2026-03-19) |

### Phase 4 - 企业功能 ✅ 已完成

> 2026-03-25 完成团队协作本地模式全部功能；2026-05-03 完成云端增量同步、离线队列、加密分享

| 功能                           | 状态                        |
| ------------------------------ | --------------------------- |
| 团队协作 - 本地模式            | ✅ 已实现 (2026-03-25)      |
| 敏感数据加密共享               | ✅ 已实现 (2026-03-25)      |
| 团队协作 - 云端模式           | ✅ 已实现 (2026-05-03) — NestJS 增量同步 + 离线队列 + 加密分享 |
| 数据存储服务 (WebDAV/S3/REST) | ✅ 后端已接线 (2026-05-02)，全量同步 UX 完成 (2026-05-03) |
| 增量同步 + 冲突检测           | ✅ 已实现 (2026-05-03)      |
| 离线操作队列                  | ✅ 已实现 (2026-05-03) — SyncQueue Prisma 模型 + 原子 claim、processing token 租约和陈旧任务恢复 |
| 加密分享 (AES-256-GCM)       | ✅ 已实现 (2026-05-03) — vault_encrypt_for_team / vault_decrypt_for_team |
| SSH 证书认证                   | ✅ 已实现 (2026-03-26)      |
| 串口连接                       | ✅ 已实现 (2026-03-20)      |
| SSH 密钥生成                   | ✅ 已实现 (2026-03-24)      |
| 高级脚本                       | ✅ 已实现 (2026-03-23)      |
| 终端工具侧栏 (Snippets + 历史) | ✅ 已实现 (2026-03-24)      |
| xterm.js ClipboardAddon        | ✅ 已实现 (2026-03-24)      |
| 主机环境变量编辑               | ✅ 已实现 (2026-03-24)      |
| SFTP Kind 列 + 权限显示        | ✅ 已实现 (2026-03-24)      |

### Phase 5 - UI/UX 系统化重构 ✅ 已完成

> 2026-05-02 完成全面的 UI 一致性与代码质量重构

| 项目                                                     | 状态                   |
| -------------------------------------------------------- | ---------------------- |
| 统一 `HostCard` 组件 (grid/list/mobile 三变体)           | ✅ 已实现 (2026-05-02) |
| 拆分 `HostsView` (395 → 263 行) 与工具栏组件             | ✅ 已实现 (2026-05-02) |
| 拆分 `PortForwardView` (646 → 272 行) 为独立子组件       | ✅ 已实现 (2026-05-02) |
| `ViewToolbar` 统一为 `min-h-14` 标准高度                 | ✅ 已实现 (2026-05-02) |
| `AppSidebar` 激活态加 3px 左侧竖条 + 默认宽度 200→176    | ✅ 已实现 (2026-05-02) |
| `TopToolbar` 三区分隔 (导航 / 标签 / 操作) + 命令面板入口 | ✅ 已实现 (2026-05-02) |
| 语义色 Token (info/warning/success) + 双主题适配         | ✅ 已实现 (2026-05-02) |
| 终端配色预设 深 16 / 浅 10 + 对比度门禁                  | ✅ 已实现 (2026-10-30) |
| 全局 `.card-interactive` 类（统一 hover/focus/press）    | ✅ 已实现 (2026-05-02) |
| Terminal 会话上下文状态条（目标 + 状态点 + 复制 SSH）    | ✅ 已实现 (2026-05-02) |
| `useStagger` 列表入场动画 hook                           | ✅ 已实现 (2026-05-02) |
| `RouteTransition` 路由切换过渡动画                       | ✅ 已实现 (2026-05-02) |
| 移除冗余文件 (`mobile-host-card.tsx`、`host-toolbar.tsx`) | ✅ 已实现 (2026-05-02) |

### Phase 6 - 终端可靠性 + UX 增强 ✅ 已完成

> 2026-05-02 修复关键的本地终端 bug，并清理代码 + 增强 UX

| 项目 | 状态 |
| --- | --- |
| 本地终端连接竞态、空白、无法输入修复 | ✅ 已实现 (2026-05-02，详见 issue.md #0) |
| WebKit (macOS / Safari) 同时按键输入丢字补偿 | ✅ 已实现 (2026-05-02) |
| 删除 deprecated `features/terminal/hooks/`，统一为 `useTerminal` | ✅ 已实现 (2026-05-02) |
| 终端右键菜单（复制/粘贴/全选/清屏/缩放） | ✅ 已实现 (2026-05-02) |
| 全局快捷键速查面板（Cmd+/ / Shift+?） | ✅ 已实现 (2026-05-02) |
| 终端无障碍属性（role / aria-label / focus-visible） | ✅ 已实现 (2026-05-02) |
| 构建产物分析脚本 + `pnpm build:analyze`（替代不兼容 visualizer） | ✅ 已实现 (2026-05-02) |
| i18n 三语种补齐 `terminal.*` / `shortcuts.*` | ✅ 已实现 (2026-05-02) |

### Phase 6.1 - 第二轮 (P0+P1+P2) ✅ 已完成

> 2026-05-02 在 Phase 6 基线上继续做 8 个细项。详见 `docs/todo.md` → "2026-05-02 第二轮"。
> 收益：首屏 gzip **259 → 242 KB**，主入口 `index.js` raw **256 → 159 KB（↓ 38%）**。

| 项目 | 状态 |
| --- | --- |
| 修复 `INEFFECTIVE_DYNAMIC_IMPORT` 警告 + xterm 真懒加载 | ✅ 已实现 (2026-05-02) |
| 修复 `Invalid input options exclude` 警告（vitest 配置外移） | ✅ 已实现 (2026-05-02) |
| 静态验证 SSH / 串口终端走同一修复路径 | ✅ 已实现 (2026-05-02) |
| 5 个全局对话框改 `React.lazy`（Settings/Host/CommandPalette/Notification/Serial） | ✅ 已实现 (2026-05-02) |
| Tailwind v4 production purge 验证（CSS gzip 仅 15.7 KB） | ✅ 已实现 (2026-05-02) |
| 终端搜索浮层（Cmd/Ctrl+F + SearchAddon + 三 toggle） | ✅ 已实现 (2026-05-02) |
| 命令面板 / 全局快捷键统一收口到 `shortcutsService` + CustomEvent 派发 | ✅ 已实现 (2026-05-02) |
| 移动端长按上下文菜单（等价右键菜单 + Sheet） | ✅ 已实现 (2026-05-02) |

#### 新增 / 修改 / 删除

- 新增：`hooks/use-global-shortcuts.ts`、`features/terminal/components/terminal-container/{terminal-search-overlay,terminal-mobile-menu}.tsx`、`vitest.config.ts`
- 修改：`vite.config.ts`（移除 manualChunks）、`layout/index.tsx`、`top-toolbar/index.tsx`、`bottom-nav/index.tsx`、`features/terminal/components/terminal-container/{container,terminal-context-menu}.tsx`、`service/shortcuts.ts`、`components/command-palette/index.tsx`、`scripts/bundle-stats.mjs`
- 删除：`view/home/`、`service/recording.ts`、`store/terminal.ts`、`features/terminal/stores/`、`view/terminal/{terminal-container,terminal-write-context,terminal-keyboard-bar,terminal.module.scss}`

### Phase 6.2 - 桌面化体验 + SFTP 队列 + Rust 可观测性 ✅ 已完成

> 2026-05-02 在 6.1 基线上继续做 4 个细项 (t1–t4)。

| 项目 | 状态 |
| --- | --- |
| **t1**：Tauri 系统托盘 + 窗口最小化到托盘 + 原生通知（仅失焦时弹） | ✅ 已实现 (2026-05-02) |
| **t1**：终端断连/出错时按窗口焦点决策原生通知 vs in-app | ✅ 已实现 (2026-05-02) |
| **t1**：会话状态条根据窗口焦点自动半透明 + tooltip 提示 | ✅ 已实现 (2026-05-02) |
| **t2**：SFTP 后端按 64KiB 分片上传/下载，事件 `sftp-progress` 推流 | ✅ 已实现 (2026-05-02) |
| **t2**：Tauri webview drag-drop → `useSftpDrop` → 自动入队 + 上传 | ✅ 已实现 (2026-05-02) |
| **t2**：`useTransferQueue` Zustand store + 浮层 `TransferPanel`（速率/ETA/状态） | ✅ 已实现 (2026-05-02) |
| **t3**：`shortcutsService` / `useTransferQueue` / `useWindowFocus` Vitest 单测 | ✅ 已实现 (2026-05-02) |
| **t4**：`tracing` + `tracing-subscriber` 替换 `env_logger`，`tracing-log` 桥接 | ✅ 已实现 (2026-05-02) |
| **t4**：移除 `state.rs` / `storage.rs` 的 blanket `#![allow(dead_code)]`，按字段精细化 | ✅ 已实现 (2026-05-02) |
| **t4**：所有 `eprintln!` / `log::info!` 迁移为带结构化字段的 `tracing::*` | ✅ 已实现 (2026-05-02) |

#### 新增

- 后端 Rust：`src-tauri/src/tray.rs`（托盘菜单 + 左键 toggle 主窗口）、`src-tauri/src/window_cmd.rs`（minimize-to-tray、show/hide/focused 命令）
- 前端：`packages/frontend/src/service/notifications.ts`、`packages/frontend/src/service/window-ux.ts`、`packages/frontend/src/service/sftp-transfer.ts`、`packages/frontend/src/store/transfer-queue.ts`
- 前端 Hook：`packages/frontend/src/hooks/use-window-focus.ts`、`packages/frontend/src/hooks/use-tray-events.ts`、`packages/frontend/src/view/sftp/use-sftp-drop.ts`
- 前端组件：`packages/frontend/src/view/sftp/transfer-panel.tsx`
- 单测：`packages/frontend/src/service/shortcuts.test.ts`、`packages/frontend/src/store/transfer-queue.test.ts`、`packages/frontend/src/hooks/use-window-focus.test.ts`

#### 修改

- 后端 Rust：
  - `src-tauri/Cargo.toml`：新增 `tauri-plugin-notification`、`tracing`、`tracing-subscriber`、`tracing-log`，给 `tauri` 加 `tray-icon`、`image-png` features
  - `src-tauri/src/lib.rs`：`init_tracing` 初始化 + `LogTracer` 桥接 + 注册 `notification` 插件 + tray setup + `on_window_event` 拦截关闭 + 注册新 window 命令
  - `src-tauri/src/sftp.rs`：`Arc<SftpSession>` 共享 + `CHUNK_SIZE` (64KiB) + `emit_progress` 节流推流 + 上传/下载结构化 tracing
  - `src-tauri/src/state.rs`：去掉 blanket `#![allow(dead_code)]`，按字段添加 `#[cfg_attr(not(unix), allow(dead_code))]` / 字段级 allow，并写明所有权语义
  - `src-tauri/src/storage.rs`：移除全局 `#![allow(dead_code)]` 后改为 *单条带文档* 的模块级 allow，明确该模块当前是 stub
  - `src-tauri/src/session/channel.rs`、`src-tauri/src/window_cmd.rs`：`eprintln!` / `log::info!` → `tracing::*` 含 `session_id` / `event` 等结构化字段
  - `src-tauri/capabilities/default.json`：补齐 `core:window:allow-{show,hide,set-focus,unminimize,is-focused,is-visible}` + `core:event:allow-{listen,unlisten}` + `notification:default`
  - `src-tauri/tauri.conf.json`：`app.windows[0].dragDropEnabled = true`
- 前端：
  - `packages/frontend/src/App.tsx`：启动时把桌面 UX 偏好同步到通知服务和 Tauri
  - `packages/frontend/src/layout/index.tsx`：挂载 `useTrayEvents()`，托盘菜单 → `shortcut:*` CustomEvent → 复用既有快捷键链路
  - `packages/frontend/src/components/settings-dialog/{index,general-settings}.tsx`：新增 *Desktop UX* section（minimize-to-tray / native notifications / notify-only-when-unfocused）
  - `packages/frontend/src/features/terminal/components/terminal-container/{container,session-status-bar}.tsx`：断连/出错按窗口焦点决策通知；状态条 unfocused 时半透明 + tooltip
  - `packages/frontend/src/features/terminal/services/sftp.ts`：兼容新的 `transfer_id` 后端参数
  - `packages/frontend/src/view/sftp/sftp-container.tsx`：拖拽覆盖层 + 队列面板 + dialog.open/save 走 `sftp-transfer`
  - 国际化：`packages/frontend/src/locales/{cn,en,fr}/app.ts` 新增 `terminal.windowUnfocused`、`settings.{desktopSection,minimizeToTray*,nativeNotifications*,notifyOnlyWhenUnfocused*}`、`sftp.{transfersTitle,transferActive_*,transferErrors_*,transferEta,transferDone,clearFinished,dropToUpload}`

#### 收益

- **可观测性**：所有后端日志统一 `tracing` 输出，`RUST_LOG` 仍兼容；新增 `transfer_id` / `session_id` / `bytes_total` 等结构化字段，方便后续接 Loki/OpenTelemetry。
- **桌面感**：从 X 关闭可隐藏到托盘；后台时 SSH 断开会跳原生 OS 通知（被聚焦时仍走 in-app toast，不打扰）。
- **SFTP 体感**：单文件 GB 级传输也能看到实时百分比 + 速率 + ETA；多任务不再阻塞列表刷新。
- **代码卫生**：Rust `cargo check` 警告由 14 条降至 0；`#![allow(dead_code)]` 全部带注释解释为何保留。
- **覆盖率**：新增 3 个测试文件，覆盖 `shortcutsService` 关键路径、传输队列状态机、窗口焦点 hook 的初始/事件路径。

### Phase 6.3 - 文档对齐 + 远程存储命令接线 ✅ 已完成

> 2026-05-02：与「按序做」一致——`docs/project.md` 待办与代码对齐；`StorageManager` 注入 Tauri，`storage_init` / `health` / `upload` / `download` / `list` / `delete` 走真实后端；设置页 S3 测试连接补充 `bucket` 参数。

| 项目 | 状态 |
| --- | --- |
| P1/P2/P3 checklist 与 `issue.md` / 代码路径一致 | ✅ |
| `lib.rs` `.manage(Arc<StorageManager>)` + `storage_*` 使用默认后端名 `default` | ✅ |
| 前端 `storageInit` 传入 `bucket`（S3） | ✅ |

### Phase 6.4 - 代码质量 + 命令补全 + 跨设备同步 UX ✅ 已完成

> 2026-05-03：拆分 8 个大文件 + 实现 Tab 补全 + 完善导出/导入/同步流程。

#### 代码质量 — 大文件拆分

> 严格按 `AGENTS.md` 行数限制（视图 300 / 组件 400 / 工具 300）拆分。

| 原文件 | 拆分后 | 状态 |
| --- | --- | --- |
| `view/teams/index.tsx` (350 行) | `index.tsx` (253 行) + `team-list-sidebar.tsx` (85 行) + `disabled-teams-view.tsx` (46 行) | ✅ |
| `host-list/host-dialog.tsx` (422 行) | `host-dialog.tsx` (261 行) + `host-form-basic.tsx` (160 行) + `host-form-actions.tsx` (80 行) | ✅ |
| `view/keychain/index.tsx` (303 行) | `index.tsx` (270 行) + `use-key-form.ts` (237 行) | ✅ |
| `view/hosts/index.tsx` (264 行) | `index.tsx` (~165 行) + `render-list-body.tsx` (~90 行) | ✅ |
| `view/snippets/index.tsx` (266 行) | `index.tsx` (~190 行) + `use-script-form.ts` (~160 行) | ✅ |

**拆分原则：** 按职责拆分——侧边栏/内联视图拆为独立组件，表单状态提取为 hook，数据渲染拆为纯展示组件。

#### 命令补全 — Tab 键拦截 + 前缀匹配浮层

| 新文件 | 功能 |
| --- | --- |
| `hooks/use-command-completion.ts` | `extractCurrentWord()` / `findMatches()` / `getCursorScreenPosition()` / `applyCompletion()` 工具函数 |
| `components/terminal-completion/terminal-completion-overlay.tsx` | 浮动补全浮层（VS Code 风格、↑↓/Tab/Enter/Esc 导航） |
| 修改 `hooks/use-terminal.ts` | Tab 键拦截（`data === '\t'` 时调用 `onTabPress` 回调，不发往后端） |
| 修改 `terminal-container/container.tsx` | Tab 补全状态 + 浮层渲染 |

**工作方式：** 在 xterm `onData` 层拦截 Tab → 提取当前词 → 前缀匹配 SQLite 历史 → 显示浮层 → Tab/↑↓ 循环选择 → 替换当前词。

#### 跨设备同步 — 导出/导入/同步流程完善

| 改动 | 说明 |
| --- | --- |
| `service/sync.ts`：`importDataFromFile()` | 原来占位符 (TODO) 替换为完整实现：按依赖顺序导入 groups/hosts/snippets/ssh_keys/known_hosts/workspaces，支持 merge/replace 模式 |
| `service/sync.ts`：新增 `syncToServer()` | 收集全部数据 → 上传 `terminal-sync-{timestamp}.json` + `terminal-latest.json` 到存储服务 |
| `service/sync.ts`：新增 `downloadFromServer()` | 从存储服务下载 `terminal-latest.json` → 调用 `importDataFromFile()` 写入本地 DB |
| `service/sync.ts`：新增 `getLastSyncTime()` / `formatLastSyncTime()` | 从 localStorage 读取并格式化上次同步时间 |
| `settings-dialog/storage-settings-dialog.tsx` | 新增「Sync Now」+「Restore from Server」按钮 + 同步状态指示器（last sync 时间 + restore mode 选择） |
| `view/settings/storage-settings.tsx` | 同上，settings 页面版 |
| i18n 补键 | `settings.lastSync` / `never` / `restoreMode` / `restoreFromServer` / `restoring` 中英法三语 |

**存储路径约定：** `terminal-latest.json`（始终最新） + `terminal-sync-{iso-timestamp}.json`（时间戳备份）。

**新增/修改文件：**

- 新增：`packages/frontend/src/hooks/use-command-completion.ts`、`packages/frontend/src/components/terminal-completion/terminal-completion-overlay.tsx`、`packages/frontend/src/view/teams/components/{team-list-sidebar,disabled-teams-view}.tsx`、`packages/frontend/src/view/hosts/components/render-list-body.tsx`、`packages/frontend/src/view/snippets/use-script-form.ts`、`packages/frontend/src/view/keychain/use-key-form.ts`、`packages/frontend/src/components/host-list/{host-form-basic,host-form-actions}.tsx`
- 修改：`packages/frontend/src/{hooks/use-terminal.ts,service/sync.ts,components/settings-dialog/storage-settings-dialog.tsx,view/settings/storage-settings.tsx,features/terminal/components/terminal-container/container.tsx,locales/{en,cn,fr}/settings.ts}`

### Phase 6.5 - Agent 错误细化 + 命令补全修复 + 串口显示 + 云同步 UX + NestJS 部署文档 ✅ 已完成

> 2026-05-03：Agent 错误语义细化、前端按错误类型分发 14 种人类可读文案、命令补全完善、Windows 串口端口显示增强、云同步 UX 完善、NestJS 自托管部署文档。

#### Agent 认证失败 UI 细化

| 文件 | 改动 |
| --- | --- |
| `session/ssh.rs` | `NotFound` 细分：OpenSSH 未安装 / Pageant 未运行 / 自定义路径无效；新增 `AddrNotAvailable` |
| `features/terminal/utils/readable-error.ts` | 新增 12 种错误分发规则 |
| `locales/{en,cn,fr}/app.ts` | 中英法三语补全新增 11 个 key |

#### 命令补全完善

| 文件 | 改动 |
| --- | --- |
| `container.tsx` | 修复 dead code：`rcItemsRef.current` 赋值重复行 |
| `use-terminal.ts` | `saveToHistory` 增加去重；`loadHistoryFromDb` 移除 `!hid` 早期返回，local session 现在也能加载全局历史 |
| `use-command-completion.test.ts` | 新增 `findAliasMatches` / `findFunctionMatches` / `getCompletionTypeLabel` 单元测试 |

#### Windows 串口端口显示增强

| 文件 | 改动 |
| --- | --- |
| `serial.rs::serial_list` | `port_type` 从原始 `{:?}` 改为用户友好文案：USB 显示厂商名+产品名+VID:PID；Bluetooth 显示 `Bluetooth`；Unknown 在 Windows 上显示 `Serial Port` |
| `docs/issue.md#22` | 添加 12 项回归测试检查清单 |

#### 云端同步 UX 完善

| 文件 | 改动 |
| --- | --- |
| `view/settings/storage-settings.tsx` | 新增 toast 通知；修复 namespace |
| `store/transfer-queue.test.ts` | 修复 7 处 TS 类型错误 |

#### NestJS Team Server 自托管部署文档

| 文件 | 改动 |
| --- | --- |
| `docs/team-server-deploy.md` | 新增完整部署指南（Docker Compose / Nginx / Caddy / 数据库维护 / 安全加固 / 故障排查） |
| `docs/project.md` | Phase 4 团队协作云端模式状态更新 |

### Phase 6.6 - TODO清理 + 端口转发持久化 + SSH Agent完善 + 测试覆盖 + 文档对齐 ✅ 已完成

> 2026-05-03：清理前端所有 TODO 占位符、端口转发规则接入数据库、工作区布局保存/加载、单元测试增强。

#### Issue #34: 前端 TODO 占位符清理 ✅ 已修复

| 文件 | 修复 |
| --- | --- |
| `service/ssh.ts:saveCommandHistory` | 改为调用 `addCommandHistory`（数据库已实现） |
| `workspace-switcher/index.tsx` | 切换工作区时调用 `saveLayout` + `loadLayout` |
| `view/port-forward/index.tsx` | 新增 `port_forward_rules` 表 + CRUD，接入数据库持久化 |

#### Issue #35: 端口转发数据库持久化 ✅ 已实现

- `port_forward_rules` 表：独立表存储转发规则，与主机解耦
- CRUD 操作：`createPortForwardRule` / `getPortForwardRules` / `updatePortForwardRule` / `deletePortForwardRule`
- 前端集成：`PortForwardView` 的 `loadForwards` 从 DB 读取，`handleStartForward` 写入 DB

#### Issue #36: 工作区布局保存/加载 ✅ 已实现

`workspace-switcher/index.tsx` 的 `handleSelectWorkspace`：

1. 切换前调用 `workspaceStore.saveLayout` 持久化当前布局
2. 切换后调用 `workspaceStore.loadLayout` 恢复新工作区布局

#### Issue #37: SSH Agent 认证接入统一 API ✅ 已实现

- `SessionService.createSshAgent`：调用 `session_create_ssh_agent`，含连接日志
- Jump Host 目标 Agent：`connect_via_jump` 接收 `use_target_agent` 参数
- `SshSession::create` 签名：新增 `use_target_agent: bool` 参数，区分跳板机自身认证与目标主机认证

#### Issue #38: 单元测试覆盖增强 ✅ 已完成

| 文件 | 覆盖 |
| --- | --- |
| `service/database/command-history.test.ts` | `addCommandHistory` / `getCommandHistory` / `searchCommandHistory` / `clearCommandHistory` |
| `service/database/port-forward-rules.test.ts` | 全套 CRUD，含字段映射和 host_id=null 边界 |
| `store/workspace.test.ts` | `loadWorkspaces` / `setActiveWorkspace` / `deleteWorkspace` / `loadLayout` / `saveLayout` |

**结果**：14 测试文件，333 测试，全部通过。

### Phase 6.7 - 测试覆盖增强 + 文档完善 + 移动端优化 + 超大文件拆分 + SSH 证书认证增强 ✅ 已完成

> 2026-05-03：补全 shell-rc / sync / command-completion 纯函数测试，更新项目文档，更新 AGENTS.md 文件拆分清单。

#### 测试覆盖增强

| 文件 | 覆盖 |
| --- | --- |
| `service/shell-rc.test.ts` | `toCompletionItems` / `matchRCItems` — alias/function 转换、过滤、去重、截断 |
| `service/sync.test.ts` | `previewTeamPackage` / `previewImportData` / `getLastSyncTime` / `formatLastSyncTime` — 全部边界（已有） |
| `hooks/use-command-completion.test.ts` | 补充 `findAliasMatches` / `findFunctionMatches` / `getCompletionTypeLabel('alias'/'function')` |

**最新结果**：15 测试文件，356 测试，全部通过。

#### 文档完善

| 改动 | 说明 |
| --- | --- |
| `docs/project.md` | 补充 Phase 6.5 / 6.6 / 6.7 章节；修正 `ssh_resize` 状态描述 |
| `AGENTS.md` 文件拆分清单 | `view/settings/index.tsx` (163 行) 和 `components/settings-dialog/index.tsx` (278 行) 已拆分至 300 行以内，移出待拆分清单 |
| `docs/issue.md` | 确认所有 Critical / Important 问题均已标记 ✅ |

#### 移动端体验

见「任务 3」章节。

#### 超大文件拆分确认

| 文件 | 原行数 | 限制 | 当前行数 | 状态 |
| --- | --- | --- | --- | --- |
| `view/settings/index.tsx` | 1203 | 300 | 163 | ✅ 已拆分（导入 6 个子 Tab 组件） |
| `components/settings-dialog/index.tsx` | 1221 | 400 | 278 | ✅ 已拆分（导入 6 个子组件） |

#### SSH 证书认证增强

| 改动 | 说明 |
| --- | --- |
| `session/ssh.rs` | `authenticate_with_cert` 支持带证书的密钥认证 |
| `commands.rs` | `session_create_ssh_cert` 命令支持密钥 + 证书参数 |
| 冲突处理 UI | ✅ 已实现（Phase 6.8，见下方章节） |

---

### Phase 6.8 - NestJS 云端同步完善 + 加密分享 + 构建优化 + UX 增强 ✅ 已完成

> 2026-05-03：完善 NestJS 增量同步 + 离线队列；前端 Team Store 双向同步 + 冲突追踪；Prisma SyncQueue 模型；团队加密分享（vault_encrypt_for_team）；前端构建优化（storage-settings 导航修复）。

#### NestJS 服务端增强

| 改动 | 说明 |
| --- | --- |
| `prisma/schema.prisma` | 新增 `SyncQueue` 模型；`Share` 新增 `encryptedData`/`isSensitive` 字段 |
| `sync/sync.service.ts` | 增量同步（`getChanges` 含 `deletedShareIds`）；乐观并发（`baseVersion`）；离线队列增删改查 + 原子 claim（最多 50 条）；`processingToken` 租约校验与 15 分钟陈旧任务恢复；冲突检测 + 解决（LOCAL/REMOTE）；加密数据支持 |
| `sync/sync.controller.ts` | 新增 5 个离线队列 REST 端点 |
| `sync/sync.controller.test.ts` | 13 个单元测试 |
| `shares/shares.service.ts` | `create`/`update` 支持加密数据；`delete` 写入 `SHARE_DELETED` 审计日志 |
| `shares/shares.controller.ts` | `create`/`update` 支持加密数据参数 |
| `main.ts` | CORS credentials 支持；`CORS_ORIGINS` 多值解析 |
| `docker-compose.yml` | 新增 `CORS_ORIGINS` 环境变量 |

#### 前端增量同步

| 改动 | 说明 |
| --- | --- |
| `service/team-api.ts` | `pushChanges` 支持加密数据 + `deleteShares`；新增 5 个离线队列方法 |
| `store/team.ts` | `sync()` 双向同步；新增 `syncConflicts`/`offlineQueueCount` 状态；新增冲突解决 + 离线队列方法 |

#### Rust 加密命令

| 改动 | 说明 |
| --- | --- |
| `vault.rs` | 新增 `vault_encrypt_for_team` / `vault_decrypt_for_team` / `vault_can_encrypt_for_team` |
| `lib.rs` | 注册 3 个新 vault 命令 |

#### 构建优化

| 改动 | 说明 |
| --- | --- |
| `team-server/vitest.config.ts` | 移除 `*.service.ts` 排除，使 service 层可被测试覆盖 |

#### UX 增强

| 改动 | 说明 |
| --- | --- |
| `layout/index.tsx` | 订阅 `shortcut:next-tab` / `shortcut:prev-tab` 事件，实现 Ctrl+Tab / Ctrl+Shift+Tab 切换标签（含 URL 同步） |
| `container.tsx` | xterm 设置从 `appStore.config` 读取 `terminalCursorBlink`/`terminalFontSize`/`terminalFontFamily`/`terminalScrollback`，终端初始化时注入；`useEffect` 动态更新 fontSize 和 cursorBlink（无需重建终端） |
| `top-toolbar/index.tsx` | SFTP 按钮增加传输中徽章，显示 `running`/`queued` 状态的传输任务数量 |

---

### Phase 6.9 - SSH Key 生成 + 命令执行 + i18n 补全 + 文档完善 ✅ 已完成

> 2026-05-03：实现 SSH 密钥生成后端；重构命令执行可靠性；补全三语种翻译；重写用户文档。

#### SSH 密钥生成

| 改动 | 说明 |
| --- | --- |
| `commands.rs` | 新增 `key_generate` Tauri 命令，支持 Ed25519/RSA/ECDSA 全类型，使用 `ssh_key` crate 生成私钥、公钥指纹 |
| `types.rs` | 新增 `KeyGenResult` 结构体和 `KeyGenerationFailed` 错误变体 |
| `lib.rs` | 注册 `key_generate` 命令，导出 `KeyGenResult` |
| `ssh.ts` (frontend) | `generateSSHKey` 改为调用 `invoke('key_generate')`，完整实现 Ed25519/RSA 2048/RSA 4096/ECDSA P-256/P-384/P-521 |
| `generate-dialog.tsx` | UI 已存在，调用链已接通 |

#### SSH 证书认证

| 改动 | 说明 |
| --- | --- |
| `ssh.rs` | `authenticate_with_cert` 已完整实现，使用 `russh::keys::Certificate::from_openssh` + `authenticate_openssh_cert` |
| `session_create_ssh_cert` | Tauri 命令已注册，接线完成 |
| `Signer trait` | `authenticate_certificate_with` 委托签名为未来扩展点，已在 Issue #5 中标注 |

#### 命令执行可靠性

| 改动 | 说明 |
| --- | --- |
| `ssh.ts` (frontend) | `execute()` 重构：移除 PTY shell hack，改用 `invoke('session_exec')` 调用后端 exec channel；捕获真实 exit code；默认超时 30s（可配置）；移除竞态条件监听器设置 |

#### i18n 三语种补全

| 改动 | 说明 |
| --- | --- |
| `fr/cmdPalette.ts` | 新增 17 个缺失键（SFTP 会话、传输队列、工作区切换等） |
| `fr/teams.ts` | 修复 `enterInviteCode` 中的西班牙语拼写错误（"invitación" → "code d'invitation"） |
| `fr/settings.ts` | 新增 4 个缺失键（连接状态提示） |
| `cn/snippets.ts` | 新增 4 个缺失键（执行历史时间/持续时间） |

#### 用户文档

| 改动 | 说明 |
| --- | --- |
| `README.md` | 完全重写：项目介绍、核心功能、快捷键速查、项目结构、技术栈、快速开始 |
| `package.json` | 新增 `description` 字段 |

---

### Phase 6.10 - 跨平台 SSH / 串口 / 本地终端可靠性 ✅ 代码已完成

> 2026-08-09：修复主机密钥验证、Jump Host 目标认证、Windows Agent 传输、串口阻塞与短写、PTY 生命周期及快捷键冲突。详见 `docs/issue.md` Issue #39。

| 领域 | 改动 |
| --- | --- |
| SSH 安全 | 按 host/port 严格校验系统 `known_hosts`；未知主机和密钥变化返回错误 |
| Jump Host | 在 `direct-tcpip` 流内建立目标 SSH 会话；连接池区分并保留跳板 transport |
| Windows Agent | OpenSSH named pipe + `russh` 原生 Pageant 回退；Agent channel 双向桥接 |
| 串口 | blocking pool I/O、`write_all`、精确字节写入、断开/拔线清理 session |
| 本地 PTY | 所有平台从用户主目录启动；PTY 初始化、shell 启动及控制 I/O 使用 blocking pool；EOF 后标记不存活 |
| 前端 | 移除冲突的系统级快捷键；垂直分屏改为 `Ctrl+Shift+\`；结构化 IPC 错误可读化 |

**验证状态**：Rust 44 项测试、格式、check、Clippy；前端 408 项测试、typecheck、production build；`git diff --check` 均通过。Windows/Linux、Pageant、Jump Host 和串口硬件场景仍需实机回归。

---

### Phase 6.11 - 发布就绪 + Team Server 安全加固 ✅ 本机自动门禁完成

> 2026-08-09 至 2026-08-10：建立统一发布门禁，清零生产源码超限文件，并完成 Team Server 认证、授权、输入验证、敏感同步、运行时与依赖安全收尾。

| 领域 | 完成内容 |
| --- | --- |
| 统一门禁 | 新增 `pnpm verify`，串行验证前端、Team Server、Rust 与源码行数；CI 覆盖 Linux Rust、三平台 Tauri、PostgreSQL 迁移和 Docker 构建 |
| 代码规模 | 拆分超限组件、视图、store、hook 和服务；447 个生产源码文件全部满足 `AGENTS.md` 限制 |
| Team Server 认证 | Token 仅存 SHA-256 摘要并兼容迁移旧记录；Token 管理路由受保护；重复注册返回冲突 |
| Team Server 授权 | 修复成员、共享、邀请、同步、冲突与离线队列的跨团队访问；敏感共享、冲突和队列保持明确安全状态，完成项清空 payload，终态失败不自动重试 |
| HTTP 安全 | 生产 CORS fail-closed、Helmet、全局及注册限流、Swagger 生产默认关闭、1MB body limit、DTO 与路径/查询验证 |
| 运行可靠性 | 数据库不可用时 health/readiness 返回 503；Compose 使用 readiness；启用 shutdown hooks；删除与审计 tombstone 在同一事务中提交；离线队列并发 claim 使用 token 租约并恢复陈旧任务 |
| 错误边界 | API Key 数据库故障保留 5xx；同步响应、离线队列和服务日志不返回或记录原始 Prisma 错误 |
| 供应链 | 锁定已修补的传递依赖；⚠️ `pnpm audit --prod --audit-level high` **未测量（NOT_RUN）**：镜像源 `registry.npmmirror.com` 不实现 audit 端点（`ERR_PNPM_AUDIT_ENDPOINT_NOT_EXISTS`），取不到结果，不得记为 0 漏洞（见 `docs/phase9/dependency-audit.md`）。Rust 侧 `cargo audit` 从 42 条降到 **13 条**（8 vulnerabilities + 4 unmaintained + 1 unsound + 0 yanked），`cargo-audit` job 已是阻塞门禁；剩余中 **1 条真实、三平台、上游无修复**（`RUSTSEC-2023-0071` rsa 0.10.0-rc.18），7 条不在任何构建图，5 条只在 Linux。台账 `docs/phase9-1/security-advisories.md`，基线 `src-tauri/security-baseline.json`，说明 `docs/phase9-2/security-remediation.md` |
| 远程存储 | 修正 S3 SigV4 scope、canonical URI/query、string-to-sign、列表 URL 与 UTF-8 编码；固定向量测试通过，真实 S3 仍待外部验证 |
| 高级脚本 | timeout 秒值正确转换并传递，`retry_count` 生效；interval/once/cron 非法配置 fail-closed，防重入并捕获异步异常 |
| Tauri 打包 | 注册 dialog/fs 插件，仅开放选定文本文件读写；CSP 允许用户配置的 HTTP(S) Team endpoint，并有静态配置测试 |

**本机验证环境**：macOS 15.7.7、Node.js 24.16.0、pnpm 10.34.3、Rust/Cargo 1.96.0。

**最终自动验证**：前端 31 个测试文件、408 项测试；Team Server 25 个测试文件、95 项测试；Rust 45 项测试；Prisma schema、lint、typecheck、前端 bundle 预算、Team Server build、Rust fmt/check/Clippy 和 447 个生产源码文件行数门禁全部通过。Bundle 初始 gzip 227.36 KB（预算 240 KB），总 gzip 510.09 KB（预算 550 KB），最大 JS chunk raw 390.87 KB（预算 500 KB）。

**后续验证边界**：2026-08-19 已补完成 Docker/PostgreSQL 容器、迁移、readiness、注册准入与关停恢复验收；macOS 本地 PTY 此后已由 Phase 6.17 的底层 round-trip 和 Tauri/xterm smoke 验证。Windows/Linux 本地 PTY、Pageant、真实 SSH/Jump Host 与串口硬件仍按 Issue #39/#46/#48 矩阵待实机执行；S3 仍只有固定向量测试。2026-10-22 修复共享启动预算传入 Rust `u64` IPC 时的 fractional timeout 边界（Issue #127）。

---

### Phase 6.12 - v0.0.1-dev.0 多平台发布自动化 ✅ 已完成

> 2026-08-11：发现 GitHub Release `v0.0.1-dev.0` 没有资产，且 Windows Tauri CI 因 SSH 创建与 Agent 签名 Future 的 `Send` 生命周期约束失败；源码修复现已通过三平台 CI。

| 领域 | 改动 |
| --- | --- |
| Windows 编译 | 连接池异步 API 与 `SshSession::new_with_*` 改为拥有 `Arc`、`String` 和 `Option<String>`；Agent public key 与 identity 在 `await` 前转为拥有值，`OwnedIdentityAgentSigner` 隔离上游借用式签名 Future；新增 `Send + 'static` 编译期回归断言 |
| 发布矩阵 | 新增 `.github/workflows/release.yml`，使用 8 个原生 runner 打包 job 覆盖 macOS（`aarch64` / `x86_64` 分架构各出一个 DMG）与 Windows/Linux 的 x64 + ARM64 |
| 安装包 | macOS 生成 DMG，Windows 生成 NSIS，Linux 生成 AppImage 与 DEB；资产名固定包含版本、系统和架构 |
| 完整性 | 上传前逐项校验资产存在且非空，随后生成并上传 `SHA256SUMS.txt`；未配置 updater JSON、Apple notarization 或 Windows Authenticode |

**当前证据**：提交 `83cd4e8` 的 GitHub Actions CI `31409070480` 全绿，前端、Team Server、源码规模、Rust、Docker 镜像、PostgreSQL 迁移以及 macOS、Windows、Linux Tauri 原生编译全部通过。本机 Rust 为 45 项测试，包含五个 SSH command Future 的 `Send + 'static` 编译回归；YAML 解析与 `actionlint` 已通过。标签 `v0.0.1-dev.0` 指向 `6965f3a`，Release 工作流 `31431531040` 的八个原生打包 job 和最终校验全部通过；8 个安装包与 `SHA256SUMS.txt` 均非空，GitHub 服务端 SHA-256 digest 与清单逐项一致。

**实机边界**：Windows/Linux 安装包构建成功不等于 OpenSSH Agent、Pageant、Jump Host、本地 PTY、快捷键或串口硬件实机通过；这些项目继续保留在 Issue #39。

---

### Phase 6.13 - 终端会话架构重构 ✅ 已完成

> 2026-08-12：参考 SideX 与 nyala-studio 的会话生命周期设计，完成终端数据流与工作台承载方式重构；视觉界面保持项目自绘。

| 领域 | 改动 |
| --- | --- |
| 会话生命周期 | 新增 `TerminalSessionManager`，按 `tabId` 持有本地、SSH、串口会话；React 路由切换只隐藏终端视图，不销毁 PTY/SSH 会话 |
| 事件流 | 新增 `TerminalSessionEvents`，按终端类型集中注册 Tauri data/close/exit 监听，并处理连接建立前的输出缓冲 |
| React 边界 | `useTerminal` 收口为 xterm surface 的输入、输出、resize 和状态绑定；启动、断开、重连由会话服务负责 |
| 工作台 UI | TerminalByUrl 常驻于主布局，支持多标签和分屏的隐藏/显示；新增自绘桌面工具栏、查找、清屏、字号、工具侧栏和全屏操作 |
| 命令投递 | `terminalEmitter` 按活动 `tabId` 定向写入，避免命令面板或 Snippet 把命令发送到错误标签 |
| 验证 | 新增会话管理器单测；前端测试、typecheck、lint、源码规模门禁通过；浏览器预览确认桌面/移动布局，浏览器环境缺少 Tauri IPC 的连接错误属于预期边界 |

---

### Phase 6.14 - v0.0.1-dev.1 开发版发布 ✅ 已完成

> 2026-08-12：终端会话架构重构完成后统一版本元数据，通过本机与远端门禁并发布新一版跨平台 prerelease。

| 领域 | 结果 |
| --- | --- |
| 版本 | 根包、Frontend、Team Server、Cargo 与 Tauri 配置统一为 `0.0.1-dev.1`；标签 `v0.0.1-dev.1` 指向提交 `412136d` |
| 本机门禁 | `pnpm verify` 全绿：前端 411、Team Server 95、Rust 45 项测试及 lint/typecheck/build/Clippy/源码规模门禁通过 |
| 远端 CI | Push CI `31553345929` 与 PR CI `31553348495` 全绿，包含三平台 Tauri 编译、Docker 镜像和 PostgreSQL 迁移 |
| 发布 | Release 工作流 `31554163901` attempt 2 全绿；macOS/Windows/Linux 双架构共 8 个安装包均非空 |
| 完整性 | `SHA256SUMS.txt` 为 862 bytes、包含 8 行；逐项匹配 GitHub 服务端 SHA-256 digest |

**Release**：`https://github.com/baicie/terminal/releases/tag/v0.0.1-dev.1`，状态为 prerelease、非草稿。macOS DMG 仍未公证，Windows NSIS 仍未 Authenticode 签名；跨平台构建成功不替代 Issue #39 的真实设备与硬件验证。

---

### Phase 6.15 - nyala-studio 终端工作台交互重构 ✅ 已完成

> 2026-08-17：参考本地 `nyala-studio` 的实例/分组/活动面板模型，重构终端工作台的前端状态与交互；沿用本项目 shadcn/ui、Lucide、语义色和主题系统，不迁移其 Workbench 框架或视觉代码。

| 领域 | 改动 |
| --- | --- |
| 活动会话 | `activeTabId` 统一控制活动 pane、焦点、标签选中态、URL `?tab=` 与命令投递；Snippet、History 和命令面板严格单播到当前标签 |
| 会话承载 | 无标签启动时不加载终端入口；首个标签出现后按需加载并保持常驻，非终端路由仅隐藏工作台；`/terminal` 的空 Outlet 层不可见且不可命中，标签/分屏切换不再因 React 视图显隐销毁 xterm 会话 |
| 分屏约束 | 每组最多两个 pane，串口标签禁止分屏；异常持久化布局自动归一化，关闭或移出分组后重新选择有效活动标签 |
| 分隔条 | 可见宽度 4px、交互命中区 20px；支持 Pointer、方向键、Home/End 和双击复位，比例限制在 20/80 并写回工作区布局 |
| 标签与面板头 | 标签改用 shadcn `ContextMenu`，支持重排、关闭、水平/垂直分屏及键盘导航；原状态条与工具栏合并为紧凑 pane header |
| 焦点与移动端 | 切换标签/点击 pane 后聚焦 xterm，活动 pane 具备 `aria-current` 与 ring；搜索、菜单和工具侧栏关闭后恢复焦点；移动端提供 44px 会话栏、底栏与安全区避让，全屏终端通过 portal 覆盖导航层并在路由/失活时退出 |
| 工作区切换 | 使用共享切换事务：保存当前布局、预载目标布局后再提交，失败时回滚；顶栏挂载工作区切换器 |

**验证边界**：前端 59 个测试文件、547 项测试通过，覆盖布局归一化、双分屏上限、标签/URL 同步、严格命令单播、焦点恢复、全屏往返节点连续性、活动 pane 语义状态、分隔条、移动会话栏/键盘、终端层按需加载/常驻及工作区切换/回滚；lint、typecheck、production build、源码行数与差异检查均通过。首屏/总 gzip 为 237.66/524.17 KB，满足 240/550 KB 预算。浏览器已检查 1440×900、1024×768、390×844、360×800 与 639/640px 断点，并覆盖深浅主题、底栏避让和全屏层级。本轮未修改 Rust、数据库 schema 或 Tauri capability；浏览器预览不能证明真实 SSH、本地 PTY、Windows/Linux、Pageant 或串口硬件交互，这些场景仍按 Issue #39 的实机矩阵执行。

---

### Phase 6.17 - 终端可靠性重建 🟡 macOS 本地核心链路完成，外部实机矩阵待验证

> 2026-08-19 至 2026-08-20：参考 MIT 项目 Nyaterm（固定提交 `70306b5c83e9f58c85a4f86a00440cd2be2cd57a`）的输出 ACK、高低水位、PTY pause/resume 和前后台排空思路，在本项目架构内重建终端数据链路；不复制其产品代码。

| 领域 | 当前结果 |
| --- | --- |
| 输入 | 恢复并精确固定 `@baicie/xterm@0.1.7`，由其 xterm 内部 `AppleWebKit` 分支处理 macOS WKWebView 重叠按键；删除前端伪历史/补全拦截，文本 `onData`、Tab、方向键、Ctrl、粘贴和 IME 原样进入单写者 FIFO；`onBinary` 原始字节复制为 `Uint8Array` 后进入同一 FIFO；不再叠加 DOM `input` fallback，避免与修复版 core 的 input handler 双发 |
| 尺寸与设置 | 创建前使用 `proposeDimensions()`，connecting 阶段缓存 latest-wins resize；`cursorStyle`、字体、scrollback、`allowProposedApi` 实时作用于当前 xterm core |
| 输出 | Rust 流式 UTF-8 解码、有界泵和 16ms/32 KiB 批处理；前端把单次 `xterm.write` 限制为 32 KiB，超大事件按 Unicode code point 边界拆分，单写入在途且 callback 后才 ACK；前台优先 RAF，受流控输出同时以 microtask 防止调度器 RAF/timer 双重暂停，fallback 中在 callback 内追加下一批并跨越短暂空队列，确保无字节计数尾批次仍可进入 xterm；Rust 以 1 MiB/128 KiB 水位暂停/恢复，并把 10 秒 watchdog 定义为“持续无 ACK 进展”而非总排空时长 |
| 生命周期 | 自然 EOF、主动关闭和重复重连幂等清理 session/meta/channel；本地 child 在初始化失败、EOF 和 close 路径统一 kill/wait/reap，关闭任务设 deadline；旧 generation 不得污染新标签；localhost OpenSSH smoke 会先终止独立 session 进程组再重启 daemon，确保测试触发真实 TCP 断线 |
| 重连 | 断线与**首次连接失败**走同一套自动重连预算（指数退避 + recovery timer），因此弱网首连不需要用户手动重试；认证/host key 等不可重试失败不消耗预算，本地 PTY 与串口不参与自动重连。自动重连期间丢弃输入、手动重连期间缓冲输入是有意设计（Issue #69） |
| SSH | TCP、认证、Jump Host 隧道、channel/PTY/shell、exec、写入和 resize 共用阶段或绝对 deadline；writer 过期命令不再后台执行，fatal completion 会结束 reader、上报 `terminal-error` 并触发生命周期清理，自然 EOF 会先 close/join writer 再释放 transport；交互连接启用 TCP_NODELAY，连接池按 forwarding 权限隔离 |
| renderer/依赖 | 隐藏终端不持有 WebGL context，context loss 回退默认 renderer；运行时与 CSS 统一使用精确固定的 `@baicie/xterm@0.1.7`，保留 typings shim 与官方 `@xterm/addon-*`，依赖契约测试禁止直接安装上游 core |

**验证状态**：恢复修复版 core 并增加 manifest/分包契约后，历史 `pnpm verify` 全绿；本次增量前端 93 个测试文件/801 项、typecheck 通过，Rust 依赖收口后的 `cargo check --locked --all-targets --all-features` 与 `cargo test --locked --lib` 143 项通过。macOS `portable-pty` 自动化已验证默认回显、`read` Unicode、`stty size=31 97` 与退出回收。2026-08-24 普通 Tauri/xterm smoke 再次通过：8,388,608 字节、10 轮会话、97×31 resize、资源回收，耗时 5.4 秒。localhost OpenSSH 重连 smoke 通过：真实断开后建立不同 session，10 轮共 11 个唯一 session，旧 generation 输出被拒绝且资源回收，耗时 6.7 秒；脚本回归 23 项覆盖异常 PID/PGID fail-closed 与宽限期后的 `SIGKILL`。后续 Phase 6.27 已补充真实 Tauri/PTY 的 SGR mouse、bracketed paste 与高位 X10/default mouse raw bytes 三 case；物理重叠按键、IME、password/agent/cert/Jump 的跨平台外部服务、Windows/Linux/Pageant、串口、vim/nano 与人工交互矩阵仍按实机验收。

---

### Phase 6.22 - 应用图标 ✅ 已生成，配色待定稿

> 2026-08-29：图标源图改为程序化生成，避免二进制资产无法复现、无法调色的问题。

| 项目 | 说明 |
| --- | --- |
| 生成脚本 | `scripts/generate-icon.py`（依赖 Pillow，需先 `python3 -m pip install pillow`）；`pnpm icon:source` 生成源图 `src-tauri/icons/icon-source.png`（1024×1024 RGBA），`pnpm icon` 再跑 `tauri icon` 重建全部平台资产 |
| 视觉构成 | Big Sur 圆角方块 + 对角深色渐变 + 顶部柔光 + 内描边 + 单层 55% alpha 光晕的发光终端提示符（`>` chevron + 光标块） |
| 配色 | `--palette aurora`（深蓝→青绿 / 薄荷绿，默认）· `violet`（紫罗兰 / 纯白）· `phosphor`（墨绿 / 琥珀，CRT 复古） |
| 资产产出 | `pnpm tauri icon src-tauri/icons/icon-source.png --output src-tauri/icons`：icns / ico / Windows `Square*Logo`+`StoreLogo` / png 多尺寸 / `android/` mipmap（含 foreground、round）/ `ios/` |
| 辅助命令 | `--previews DIR` 输出 512px 三配色对比；`--gallery DIR` 输出三配色 × 512/256/128/64/32 画廊 **并写出 `index.html` 对比页**（含浅色/深色底座模拟），一条命令即可复现整个预览 |

**验证边界**：已通过像素级校验（四角透明、中心不透明、方块跨度 100–924、提示符强调色 `(95,242,200)`），但图标观感需人工目视确认；画廊页位于 `dist/icon-preview/index.html`（`dist/` 已被 git 忽略，本地执行 `python3 scripts/generate-icon.py --gallery dist/icon-preview` 可重新生成）。换配色后必须重跑 `pnpm tauri icon` 才能更新打包资产。

---

### Phase 7 - 可靠性收口：把静默失败改成可见失败 ✅ 代码与自动化测试完成，发布验收仍待实机

> 2026-10-31 至 2026-11-01（`aba82ed..b587ac0`，16 个提交）：先做 6 模块审查，再按「失败必须可见」逐处修复，随后完成 Phase 7.0–7.4 五个阶段。下表测试数字引自提交说明与本地复跑记录；本轮**没有重采实机证据**。

| 领域 | 改动 | 提交 |
| --- | --- | --- |
| SFTP 传输队列 | 新增 `service/sftp-transfer-queue.ts`：状态机 `queued → running → done/error` 与 `queued → cancelled` 真取消；并发上限在同一次同步段内写入运行槽位（实测 10/50/100 入队时 running 恒为 3）；同一 `transferId` 最多启动一次；终态不可再转换，重复/乱序/迟到事件被忽略且槽位只释放一次；调度顺序由 LIFO 改为 FIFO。`running` 的取消返回 `unsupported-running`（Rust 侧无 `sftp_cancel*` 命令），UI 对运行中记录禁用取消并给出说明。`transfer-panel` 拆出 `transfer-row` | `3c147e4` |
| 同步与存储 | `sync-import` 每条语句重开连接改为复用 `getDb()` 单例，整包 `BEGIN IMMEDIATE … COMMIT`，失败 `ROLLBACK`，并发导入串行化；`connection` 只在 schema + PRAGMA 全部成功后才发布；`sync-export` / `sync-team` 的 5 处静默 `[]` 改为 `selectStrict`，读失败中止导出/上传（空备份不再可能覆盖服务器真实备份）；`storageDownload` 改为 `ok/notFound/error` 三态；`script-executor` 增加退避+抖动与 5 路并发信号量，部分失败记 `partial`；通知数组上限 100 | `bff6b9e` |
| 终端输出管线 | `output-buffer` 的 delivered 回执表加上限（4096 条 / 8 MiB），触顶回压而非静默增长；`output-scheduler` 拒绝入队时作废回执，溢出时逐条作废并归还流控额度，消除旧输出二次打印 | `bff6b9e` |
| Team Server | 离线队列 `CREATE` 命中已存在 id 判为冲突（不再无版本守卫全量覆盖）；同步增量游标改为查询前捕获并加 `lte` 上界；三处「先查后写」改为条件 `updateMany` + count 校验（REST 409 / push conflicts / 队列重试）；`addMember` 的 P2002 转 409；非 creator 强制冻结 `permission` 与 `isSensitive`（防止把他人敏感分享降级为明文）；LINK 邀请 token 首字符限定字母数字（修复约 1/64 邀请链接被 `IdentifierPipe` 拒成 400） | `f9d93ac` |
| Rust 后端 | `port_forward` 的 bind 提前到命令内执行，失败返回 `Err` 且不插入任务表（原先在 `tokio::spawn` 内 bind 却立即写 `status:"active"` 并返回 Ok，端口被占用时界面显示已启动、实际无人监听）；remote 转发的 `tcpip_forward` 网络等待移出全局锁；accept 出错改 10ms→2s 指数退避、连续 10 次或不可恢复即停止；`sftp` 通道/子系统/握手三类失败不再统一映射为 `SessionNotFound`；下载前建目录失败不再被 `let _` 丢弃；`ssh_writer` 单次队列/响应超时不再永久注销 writer（worker 区分 Fatal 与 TimedOut）；三处 `reqwest` 客户端补 connect/整体 timeout | `6ad2d8c` |
| 脚本与门禁 | macOS 专属工具（`dscl` / `dseditgroup` / `chown` / `chmod`）由 import-time 解析改为惰性记忆化，修好 Linux/Windows CI（根因是 `terminal-smoke-password-sshd.mjs` 顶层 `resolveNativeTool` 在非 macOS 主机直接 throw）；`verify.mjs` 的 scripts 组由手写 16 项改为 `readdir` 通配收集，补回长期漏跑的 `build-verification-evidence.test.mjs` 与 `macos-frontmost.test.mjs`；`ci.yml` 的 source-size job 增加 `node --test scripts/*.test.mjs`；证据门禁的直跑守卫改两侧 `realpath` 比较，修复路径含软链时门禁静默不执行（退出码 0、零输出） | `7c83029` `5ec331c` |
| Vault 持久化（P7.2） | 三条写路径由 `fs::write` 截断写改为唯一下沉提交点 `commit()` → `write_atomic()`（同目录 NamedTempFile → write → flush → sync_all → persist）；Unix 用 rename，Windows 用 `MoveFileExW(MOVEFILE_REPLACE_EXISTING)` 一次替换，不做 remove-then-rename（那会制造「没有 vault 文件」的窗口）；`change_password` 在 `commit(candidate)?` 成功后才切换内存 master_key；临时文件 0600，已有文件更严则沿用；明文与密钥进 `Zeroizing`。新增 11 个用例，故障注入含线程局部写入 budget、只读目录、目标占成目录、进程被杀残留临时文件 | `9900c50` |
| UI 打磨（P7.3） | 标签栏连接状态由三态外观扩到六态并**打通数据口径**：`Tab.connectionStatus` 增加 `reconnecting`/`error`，投影层不再折叠（原为「六态外观配三态数据」）；非健康态在 ≥sm 显示本地化状态词，动效走 `motion-safe`；SFTP 传输行新增「传输中 · N%」与「运行中无法取消」可见说明，运行中取消按钮 disabled 且 aria-label 承载完整原因；Skeleton 改 `motion-safe`；主机空态改走 i18n。`stripProcessLocalTabState` 落盘丢弃该字段，重启不会残留「重连中」 | `dbda6a7` |
| Updater 收口（P7.4） | 失败分五类（offline / timeout / unreachable / unconfigured / signature），signature 优先匹配，避免验签失败被「未配置」的温和文案掩盖；offline 仅在 `navigator.onLine === false` 时报，不把服务端故障甩给用户网络；版本号改用 `getVersion()` 真实值并常驻显示，版本读失败不再把「检查成功」变成失败；安装入口不渲染按钮并写明阻塞原因（当前公钥为占位符，必然验签失败） | `1c1d107` |
| 文档 | 新增 `docs/coding-rules.md`（8 节可执行编码规则，每条配反面实例与 enforcement 级别）与 `docs/code-quality-review-2026-10.md`（6 模块、143 条分级审查发现）；发布文档对齐 22 处事实错误（MobX→Zustand、7→8 个安装包、删除不存在的 lipo/universal 描述、updater 三模式真实边界）；`AGENTS.md` 门禁数字更正；补充 Issue #152/#153 实现规格 | `1eeebb7` `08ff6ce` `b924f89` `b587ac0` |

**本轮后仍然待验证（不得标成已完成）**：`updater-signed` 从未在真实密钥下执行过；Windows/Linux 实机安装与升级为 NOT_RUN；真实 S3 仍只有固定向量；macOS 物理键盘、中文 IME、Option/dead key 与真实合盖唤醒仍需人工；串口需真实硬件。

**本地门禁（2026-11-01 实测）**：前端 1283 用例、Team Server 116 用例、Rust 247 单测 + 3 集成测试、Node 脚本 246 项、558 个生产文件行数门禁，全部通过。

**证据与环境**：源码指纹 `81ffa0bf…`，6 份实机证据已由 run `41112206442` 重采并通过 evidence gate。Linux job 的剩余失败已定性为 `Run the real Linux shell interaction matrix` 的三条 zsh 用例（触到 30 秒 deadline），判定层缺陷已在 `f74a33e` 修复；底层触发原因标为 BLOCKED_EXTERNAL（见 Issue #156）。

**已知残余风险**：导入事务在 `tauri-plugin-sql` 的 sqlx 连接池下**不构成原子事务**（Phase 8 P8.2 已确证：插件无事务 API，每次 execute 都是独立的 `pool.acquire()`）。**此前的「最坏为 COMMIT 报错、整批回滚，属可见失败」是错误论断，已作废**——实际最坏形态是：(a) 某条语句拆到另一连接后立即自动提交，导入随后失败也回滚不掉，导致**半导入落盘且不报错**；(b) 持有 BEGIN 的连接归还空闲队列后，其他模块的写请求被并入该事务，导入 ROLLBACK 时**他人的写静默丢失**。详见 `docs/phase8/audit.md`；Vault 的 `vault_unlock` 不校验密码与 `vault_create` 会覆盖已存在文件（Issue #152/#153，需格式与契约变更）；Windows 上的 `MoveFileExW` 语义仅由 vendored 源码确认，未实机验证。

---

### Phase 9.2 - 同步完整性、依赖安全与 RC 加固 🟡 代码与自动化门禁完成，实机证据待重采

> 2026-11-02，分支 `feat/phase9-2-sync-security-hardening`，起点 `2f1d68f`。
> 完整交付见 `docs/phase9-2/`（8 份文档），逐项状态见其中 `final-report.md`。

| 领域 | 改动 |
| --- | --- |
| 同步冲突 5 处 P0 | 解决冲突时绕过 CAS（条件写被替换为无条件写）、敏感共享可被非创建者以明文覆盖、失败被伪装成成功、REMOTE 解决未落盘即删冲突、毫秒墙钟与版本协议混用。五处均在 `84f73b0` 修复，每处都有「先红后绿」的回归 |
| 同步端到端验证 | 新增 4 个 pg-spec 文件、29 项；真实 PostgreSQL + 真实 `SyncService` + 两个独立客户端 store（`vi.resetModules()` 各自持有 SQLite），唯一替换的是 `fetch`。总计 **9 文件 / 80 项**，C1–C12 覆盖并发、敏感、失败注入、崩溃与分页边界。断言读的是**服务端行与客户端 SQLite 行**，不是返回值 |
| 依赖安全 | `cargo audit` **42 → 13 条**（25 vuln + 9 unmaintained + 4 unsound + 4 yanked → 8 + 4 + 1 + 0）。核心动作是 `russh 0.60 → 0.65`、`ssh-key 0.6 → 0.7.0-rc.11` 与 15 个依赖升级。剩余：7 条不在任何构建图、5 条只在 Linux（Tauri 托盘/通知栈）、**1 条真实全平台且上游无修复**（`RUSTSEC-2023-0071` rsa 0.10.0-rc.18） |
| 安全 CI | `cargo-audit` 从 `continue-on-error: true` 改为**阻塞门禁**，由 `scripts/security-gate.mjs` 以三态退出码裁定；覆盖 vulnerabilities + unsound + unmaintained + yanked 四类；基线键为 `kind\|id\|crate` + 版本，所以 rsa 的两条不会互相搭便车。自测 27 项 |
| 证据门禁 | `check-verification-evidence.mjs` 此前只能经 `pnpm verify` 抵达、CI 无任何 job 调用。现已接入 `source-size` job（改名 `Repository gates (source size, evidence, script tests)`）作为**阻塞步骤**，与 359 项脚本自测同 job 运行 |
| 身份迁移 | 只交付方案（`identity-migration-plan.md`）：清点 4 处硬编码 `com.baicie.termius` 的脚本、给出 T1–T12 测试前置条件。**未改 identifier / productName，未移动或删除任何旧数据目录** |

**门禁状态（2026-11-02 本机实跑）**：前端 150 文件 / 1347 项、Team Server 25 / 117、真实 PostgreSQL 9 / 80、Rust 302 + 3、脚本 359、560 个生产文件行数门禁，全部通过；`cargo fmt --check`、`cargo clippy -D warnings`、前端 lint/typecheck 全绿。

**✅ 已闭合**：6 份验收证据已由 real-machine-matrix 在真实 runner 上重采（run `41434165000`，sha `a093fc7`，指纹 `365bdee7…`），`check-verification-evidence.mjs` 报 **0 problem**；Linux zsh 探针 14 用例（bash 7 + zsh 7）全绿；macOS 冷启动当前源码实测 debug 7679 / 4042 / 3301 ms、release 4692 / 3621 / 3128 ms。

**⚠️ 仍未闭合**：前端依赖漏洞审计 **NOT_RUN**（镜像源无 audit 端点，「未测量」≠「无漏洞」）；`RUSTSEC-2023-0071`（rsa 0.10.0-rc.18）上游无修复版本；macOS 远程冷启动的约 20% WebKit `-1004` 失败率**未被本阶段修复**，三次观测不足以排除它；空 `$HOME` 的真实 Debian 新账户是否会撞上 `compinit` 提问仍未测。证据绑定代码身份——**任何 `FINGERPRINT_PATHS` 内的改动都要重采**。

---

### Phase 9.3.2 - 合并收口：Share REST CAS 与冷启动可观测性 🟡 代码与本地门禁完成，证据待重采

> 2026-11-03，分支 `feat/phase9-2-sync-security-hardening`，审查基线 `01836c9`。

| 领域 | 改动 |
| --- | --- |
| Share REST 并发 | `PUT /teams/:teamId/shares/:shareId` 必须携带 `baseVersion`；服务端用 `version` 原子 CAS，旧版本晚提交返回 409，缺失版本返回 428。权限检查仍在写前执行，非创建者 READONLY 仍返回 403 |
| 真实 Nest 集成 | 新增 `shares-nest-http.pg-spec.ts`：真实 Nest Express adapter、ValidationPipe、ApiKeyGuard、DTO、PostgreSQL 与实际 HTTP，覆盖 GET/POST/PUT/409/428/403/404/401/400 和 BigInt 序列化 |
| 冷启动可观测性 | `terminal-mounted` detail 补 workspaceId；新增 `ready → terminal-mounted` 3 秒预算；trace 写入改为串行队列，关键阶段可等待，修复 `ssh-connect-start` 早于 `session-create-requested` 的因果倒置 |
| Probe 配置预算 | 冷 WebView 首次 IPC 约 1.8s，1s 配置预算会让所有 gate 超时并回落到 app；instrumented 构建改为 3s，产品构建保持 1s |

### Phase 9.4.1 - 修复后冷启动根因收口 🟡 代码与本地门禁完成，实机复测待做

> 2026-11-03，分支 `feat/phase9-4-rc-reliability`，stacked 于 `3cd02c1`。

| 领域 | 改动 |
| --- | --- |
| 压力测试事实 | 修复后 A run `41607668007` 293/300、B run `41612216952` 291/300；完整 300 个样本与二进制 SHA 已校验，不再标 NOT_RUN |
| 失败分类 | `ssh-path` 拆为 `ssh-request-not-entered-rust` / `ssh-tcp-pending` / `ssh-auth-pending` / `ssh-pty-pending` / `ssh-shell-no-output` / `ssh-prompt-marker-missing` |
| 产品修复 | 恢复的远程 tab 不再因 host 查询未完成被本地 fallback 抢占；`tab === undefined` 时 session hook 保持 disabled，不再误建本地 PTY |
| 完整性门禁 | 新增 `--expected-samples`、1..N 连续性、sampleIndex 一致性、JSON/结构校验与 `MEASUREMENT_COMPLETE_WITH_FAILURES` / `RELIABILITY_PASS` 判词；事实基础设施错误 exit 3 |
| 证据 | 每样本记录源码 SHA、父提交、clean 状态、timeout、环境；workflow 生成 `provenance.json` 与 `cold-start-build.json` |

**本地门禁（2026-11-03 实跑）**：前端 **152 文件 / 1367 项**、脚本 **383 项**、
typecheck、ESLint、563 个生产文件行数门禁、actionlint 通过。

**仍未闭合**：修复后真实 300 次复测 **NOT_RUN**；跨样本隔离负面测试 **NOT_RUN**；
`terminal-not-mounted` 的产品机制 **NOT_RUN**；六份验收证据因源码进入
`FINGERPRINT_PATHS` 已失效，必须由 real-machine runner 重采。

**本地门禁（2026-11-03 实跑）**：前端 **151 文件 / 1365 项**、Team Server **25 文件 / 119 项**、真实 PostgreSQL **11 文件 / 94 项**、Rust **302 单测 + 3 集成测试**、脚本 **371 项**、563 个生产文件行数门禁、bundle budget（initial gzip 130.28 KB / total 572.71 KB）全部通过。

**✅ 证据状态**：最终源码 `44ae449` 已由 real-machine run `41605898002` 重采 6 份证据，指纹 `6d7536e7…`，debug SHA `2bf151cb…`、release SHA `88ba4714…`；证据门禁 0 problem。此前 `01836c9` 的指纹失配是门禁的正确阻断，不是产品回归。

### Phase 9.5 - Integration Closure & Real Upgrade Foundation 🟡 基础完成

> 2026-11-05，分支 `feat/phase9-5-upgrade-integrity`，base `a7a65bc`（stacked，不是 main）。

| 领域 | 结果 |
| --- | --- |
| Phase 9.4.2 归档 | `PHASE_9_4_2_ENGINEERING_CLOSED=YES`；900 样本 0 个最终 local；六份证据 0 problem；`d4a972a` CI 11/11 |
| PR 集成 | PR #6 `CLEAN` 11/11；PR #7 18 unique commits；模拟 post-#6 rebase 0 冲突、门禁 0、source-size 568 |
| 真实升级 | 发布 `0.0.1-dev.1` → `0.0.1-dev.2` PASS；`dev.1` → 当前源码 `0.0.1-dev.3-local` PASS |
| schema | hosts 20→22 列；settings 全键、workspaces/layout、Team Sync 本地 5 表、vault 文件逐字段 PASS |
| 备份 | 当前 B 的 `pre-migration-<epoch>.db` 生成且可读回；dev.2 无备份能力，NOT_RUN |
| 故障 | 损坏 DB、只读目录、重复启动、备份可读 PASS；迁移中断/磁盘满/自动恢复/B→A NOT_RUN |
| 平台 | macOS 本机 PASS；Linux/Windows 适配器 NOT_RUN |
| 签名/身份 | notarization/Authenticode/updater pubkey BLOCKED_EXTERNAL；T1–T12 NOT_RUN |
| 判定 | `READY_FOR_RC=NO`、`READY_FOR_RELEASE=NO` |

详见 `docs/phase9-5/implementation-report.md`。

### Phase 9.5.1 - Cross-Platform Upgrade & Recovery Hardening 🟡 进行中

> 2026-11-05，继续在 `feat/phase9-5-upgrade-integrity`（PR #8 Draft）上完成。

| 领域 | 结果 |
| --- | --- |
| 当前 HEAD CI 升级 | **PASS**：run `42003371472` 5/5 job，macOS current 7/7；B=`0.0.1-dev.4-local`、source `78dd0d8`、SHA `dcd865d1…`；普通 CI `42003381820` 11/11 |
| 真实迁移中断 | **PASS**：`agent_forwarding` 已提交、`shell_integration` 缺失时 SIGKILL；重启后两列齐全、字段级验证 |
| 备份恢复 | **PASS**：复制 `pre-migration-<epoch>.db`、删除 WAL/SHM、A 启动读回、SHA 一致 |
| B→A 降级 | **PASS（读取）/ PARTIAL**：A 可读加法 schema、数据哈希未变；无降级状态机 |
| Linux DEB | **PASS**：真实 `apt-get`/dpkg、`dpkg-query` 版本变化、字段级数据、Team Sync 本地 |
| Linux AppImage | **PARTIAL**：同路径替换 + SHA 校验；headless WebKit/EGL 启动限制见 `docs/phase9-5/linux-upgrade-verification.md` |
| Windows | **PARTIAL**：共享 runner 只读预检正确 fail-closed；升级 E2E **NOT_RUN** |
| 故障五事实 | **完成**：`fault-assessment.mjs` + 5 项负测试；独立 `check-upgrade-evidence.mjs` 门禁 |
| 证据 | 指纹由 `d14fb1d1…` 变为 `b73c5fd2…`，已用 run `41970525110` 官方重采六份证据，0 problem |
| 判定 | `PHASE_9_5_1_IMPLEMENTATION_COMPLETE=YES`；`READY_FOR_RC=NO` |

详见 `docs/phase9-5/phase9-5-1-implementation.md` 与 `docs/phase9-5/ci-current-version-upgrade.md`。

### Phase 9.5.2 - Upgrade Trust & Secure Data Continuity 🟡 实现完成，外部环境待补

| 领域 | 结果 |
| --- | --- |
| 证据契约 | 10 场景、22 项负测试；PASS 必须全部 required checks/facts PASS；payload-only 才允许 PARTIAL；校验 sourceSha/runId/artifact SHA/恢复 A 启动/降级 B 列/中断缺失列 |
| 备份恢复 | checkpoint busy/log 校验、sidecar 先删后 rename、最早备份、A 快照校验、A 启动证据 |
| Vault | Node 24 Argon2id/AES-GCM fixture + Rust 已知答案；升级后独立解密/错误密码拒绝；app-level unlock NOT_RUN |
| Team Sync | TeamMember BigInt 修复；full AppModule 真实 Nest HTTP + PostgreSQL 同步；PG 96 项通过；跨版本客户端 NOT_RUN |
| Windows | 隔离状态机 8 项负测试；共享 runner fail-closed；一次性 profile/VM 与 A→B NOT_RUN |
| 降级 | A 读取加法 schema + B 快照字段保留 PASS；不兼容未来 schema NOT_RUN |
| 磁盘满/恢复 | busy checkpoint/崩溃窗口/ENOSPC NOT_RUN |
| Updater | latest.json 静态契约/负测试；运行时下载/验签/安装/重启 NOT_RUN |
| 判定 | `PHASE_9_5_2_COMPLETE=PARTIAL`；`READY_FOR_RC=NO`、`READY_FOR_RELEASE=NO` |

详见 `docs/phase9-5/phase9-5-2-implementation.md`。

### Phase 9.5.3 - Process Lifecycle & Crash-Safe Recovery 🟡 P0 完成，外部环境待补

| 领域 | 结果 |
| --- | --- |
| 进程生命周期 | 异步 exit/close，SIGTERM→SIGKILL，日志 close 后写入；7 项单元测试；真实 normal/restore 为 graceful |
| 恢复状态机 | 8 阶段、顺序断言、crash point hook（仅测试开关）；`backup restore stages` 入报告 |
| busy checkpoint | 真实第二个 SQLite 连接测试，checkpoint 非零退出 |
| 未完成 | 进程组/lsof、crash point 逐点执行、ENOSPC、Windows disposable、Vault app-level、Team Sync 跨版本、updater 运行时、AppImage stock |
| CI/判定 | E2E `42019746261` 5/5、CI `42019753323` 11/11；`PHASE_9_5_3_ENGINEERING_COMPLETE=PARTIAL`；`READY_FOR_RC=NO`、`READY_FOR_RELEASE=NO` |

详见 `docs/phase9-5/phase9-5-3-implementation.md`。

### Phase 9.5.4 - Crash Recovery Evidence & Upgrade Safety Closure 🟡 P0 门禁完成，真实 crash 矩阵 PASS

| 领域 | 结果 |
| --- | --- |
| Stop fail-closed | `requireStopped` 拒绝 spawn-error/timeout/exit/close/logError/非预期信号；10 项 lifecycle 测试；`raceAfter` 清理计时器泄漏 |
| Quiescence | process/streams/process-tree/lsof DB 四事实 PASS（E2E 10 份报告）；Windows 无 pgrep NOT_RUN |
| Real crash matrix | 独立 `restore-worker.mjs` 在 8/8 阶段真实 `SIGKILL` + control；PID 归属、精确文件集 SHA、integrity/content 全断言 |
| Recovery retry | 独立 retry 进程：6 阶段 `restored`、2 阶段 `already-restored`；最终只留备份 DB |
| Busy checkpoint | 真实第二连接测试 PASS |
| ENOSPC | staged restore（macOS DMG + Linux tmpfs）与产品迁移 disk-full（64 MB DMG：0/2 新列、数据可读、释放后收敛）均实测；安装 B/fsync NOT_RUN |
| 未完成 | 安装 ENOSPC、Windows disposable、Vault app-level、Team Sync 跨版本、updater 运行时、AppImage stock；产品启动恢复已由 Phase 9.6 补齐 |
| 判定 | `PHASE_9_5_4_ENGINEERING_COMPLETE=PARTIAL`；RC/Release NO |

详见 `docs/phase9-5/phase9-5-4-implementation.md`。



### Phase 9.6 - Product Recovery & Cross-Platform RC Closure 🟡 P0 产品恢复完成

| 领域 | 结果 |
| --- | --- |
| 产品自动恢复 | Rust `db_recovery`：迁移标记、启动检测、快照校验、8 阶段恢复；部分迁移自动恢复，无有效快照 MANUAL 不覆盖；E2E interrupted `product recovery=PASS` |
| 恢复 UI | MANUAL/RESTORE_INTERRUPTED 阻断并显示脱敏状态；不提供危险覆盖操作 |
| 证据 | 官方重采 run `42158238718`，指纹 `47c25a03…`，门禁 0 problem；CI `42160597380` 11/11 |
| 未完成 | Windows NSIS、Vault app-level、Team Sync 跨版本、updater 运行时、安装 ENOSPC、AppImage stock |
| 判定 | `PHASE_9_6_ENGINEERING_COMPLETE=PARTIAL`；RC/Release NO |

详见 `docs/phase9-6/implementation.md`。



### Phase 9.6.1 - Recovery Safety Audit & Startup Gate Hardening 🟡 P0 门禁完成

| 领域 | 结果 |
| --- | --- |
| 启动门禁 | `StartupGate` 根组件，只有 HEALTHY/RECOVERED 挂载 App；Tauri 异常 fail-closed；`getDb` 第二道门；14 项负向测试 |
| 裁决持久化 | `RecoveryVerdict` + 只读状态命令 + 显式 retry |
| 标记协议 | v2 targets/migrationId，Core/Team 共用、合并、v1 兼容；后端完成校验 |
| 备份边界 | canonicalization 拒绝目录外符号链接 |
| Windows | 目录 fsync backup-semantics；真实 Windows `cargo test` NOT_RUN |
| 证据 | E2E `42174132285` 5/5；证据 `42174128131` 指纹 `fbfa5a00…`，门禁 0 |
| 未完成 | 多实例恢复锁、Team 应用级崩溃 E2E、Windows 真实文件系统测试 |
| 判定 | `PHASE_9_6_1_ENGINEERING_COMPLETE=PARTIAL`；RC/Release NO |

详见 `docs/phase9-6/phase9-6-1-safety-closure.md`。

### Phase 9.6.2 - Migration Transaction & Recovery Concurrency Closure 🟡 标记/锁/门禁收口

| 领域 | 结果 |
| --- | --- |
| 标记生命周期 | 损坏/未知版本 fail-closed；备份失败只回滚本次创建；合并保留旧快照 |
| 快照 pin | `active_snapshot` 固定保留活动标记引用的快照 |
| 并发恢复 | `RecoveryLock` OS 文件锁；第二实例 fail-closed；真实双进程 E2E NOT_RUN |
| 前端门禁 | `getDb` 先断言；`select` 传播门禁拒绝；4 项测试 |
| Windows | windows-latest 实跑 `cargo test --lib db_recovery` 9 passed；目录 flush 容忍 `ERROR_ACCESS_DENIED` |
| 证据 | E2E `42189361366` 5/5；证据 `42214762202` 指纹 `c138d564…`，门禁 0 |
| 未完成 | Team 应用级 SIGKILL、Windows 完整文件系统矩阵/NSIS、双进程并发 E2E |
| 判定 | `PHASE_9_6_2_ENGINEERING_COMPLETE=PARTIAL`；RC/Release NO |

详见 `docs/phase9-6/phase9-6-2-recovery-concurrency.md`。

### Phase 9.6.3 - Final Recovery Safety Closure & Phase 9.7 Entry Gate 🟡 数据安全闭环，平台项待补

| 领域 | 结果 |
| --- | --- |
| 事务所有权 | 标记 v3（transaction_id/owner）；跨进程或旧版本标记拒绝合并；VACUUM 失败逐字节回滚 |
| 恢复互斥 | OS 文件锁 + 进程内异步互斥；启动探测锁、第二实例 fail-closed；真实双进程 E2E PASS |
| 完成语义 | 完成/清除核对事务 ID；清除失败返回 RestoreInterrupted；retry 阻断裁决一致 |
| Windows | windows-latest 19 项恢复测试 PASS；reparse/ACL/NSIS NOT_RUN |
| Team SIGKILL | 1/3/5/10 目标点、恢复、幂等、数据完整性 PASS（E2E `42249215589`） |
| 判定 | `PHASE_9_6_3_ENGINEERING_COMPLETE=PARTIAL`、`PHASE_9_7_ENTRY_READY=PARTIAL`；RC/Release NO |

详见 `docs/phase9-6/phase9-6-3-final-data-safety.md`。

---

### Phase 9.7 - Cross-Platform Product Acceptance & RC Hardening 🔄 P0-A 代码完成

| 领域 | 结果 |
| --- | --- |
| 单实例 | 插件首个注册；运行时锁 + inode 校验；第二次启动激活首进程 |
| 绕过修复 | Retry/完成/备份/getDb 校验运行时锁；未持锁不升级 HEALTHY |
| 真实 E2E | 三进程 SIGKILL/数据库读写/激活；E2E `42344829575` 5/5；证据与最终 CI 见后续 |
| Vault | 服务级 probe（创建/锁定/改密/重启）；UI 与 A→B NOT_RUN |
| 会话锁 | 缓存/初始化中每次校验；锁失效关闭句柄并阻断；fd inode 校验；生产构建无 Vault probe |
| 未完成 | Windows NSIS、Team Sync 跨版本、Updater runtime、Linux AppImage stock |

详见 `docs/phase9-7/phase9-7-product-acceptance.md`。

### Phase 9.8 - Data Integrity, Sync Isolation & Real SSH Acceptance ✅ 已合入（PR #16 → `6c5e842`，各 WP 亦单独合并 #10–#15/#17–#21）

六个 WP 各自独立 PR、再由 PR #16 整合。判据是「真实进程/真实协议」，不是 mock：

| WP | 内容 | 关键点 |
| --- | --- | --- |
| 9.8-A | SFTP staged upload | 暂存 + 备份替换，失败不再截断原文件；18 项故障测试 + 真实 OpenSSH sftp-server |
| 9.8-B1 | 同步身份隔离 | 不可变 round 上下文，分页中途切 endpoint/token 即中止；两个真实 HTTP 服务端 |
| 9.8-B2 | 首同步整窗 | `X-Sync-Protocol` 协商，协议 1 整窗 ≤5000、超限/矛盾声明 426；真实 PG 0/1/199/200/201/500 |
| 9.8-C1 | SSH writer 超时 | 区分队列超时与已开始超时；已开始的写超时退役 writer 并报「可能已部分送达」 |
| 9.8-C2 | `-R` 真实 SSH | 真实 sshd 上绑定/双向/并发/半关闭/cancel/重复绑定/断开释放 |
| 9.8-D | 修改时间与本地化 | SFTP 改用 `modified()`，未知显示 `—`；三语键集 parity 测试 |

证据：矩阵 `42464747336` 3/3，指纹 `df379960…`，门禁 0 problem。最终 CI `42480227136`（`6a19662`）**11/11**；
Upgrade E2E `42481700333`（`4f7b83b`）**6/6**。
🟡 真实 GUI 截图（无 Screen Recording 权限）、`-R` 打包产品实机、Windows sshd fixture 仍 NOT_RUN。

### Phase 10 - Personal Daily Driver ✅ 已合入（PR #22 → `cde1e0c`）

定位从「广泛的管理平台」收敛为个人日用终端：Terminal-first / Local-first / Keyboard-first / Reliability-first。

| 里程碑 | 结果 |
| --- | --- |
| M1 凭据边界 | `credential-boundary` + `vault-secret-provider`；`hosts`/`ssh_keys` 的 `password`/`private_key`/`passphrase` 在 SQL 中恒为 NULL，秘密进 Vault，行上只留 `credential_ref`；有引用但 Vault 不可用即失败，不退化为空密码 |
| M1 导出脱敏 | 普通导出与**团队包导出**两条路径都走字段白名单（团队包这条是第二轮独立审查发现的漏网路径） |
| M2 主机搜索 | 命令面板改为全量排序后截断（原 `hosts.slice(0,20)` 使第 21 台永不可搜），1/20/21/100/1000 矩阵 |
| M2 Quick Connect | 支持 `ssh -p 2222 user@host`（选项前置），36 项语法矩阵 |
| M2 快捷键持久化 | 写入 settings、冲突显式拒绝、恢复默认、导入导出；修复「恢复默认把 Ctrl+J 换成 Ctrl+K」的按 action 合并缺陷 |
| M2 安全粘贴 | 统一 PastePolicy，多行/控制字符/超大文本先预览确认，不改写、不隐式回车 |
| M3 Terminal-first | 导航分 primary/secondary/advanced；索引路由指向终端常驻层（`element: null`，避免第二个 TerminalContainer）；不删路由 |

两轮独立审查：外部指出四处 P0，修复后独立 agent 逐条证伪，**推翻了先前两项 PASS**
（团队包导出泄露、`HOST_WRITE_PATH_UNIFIED` 越界结论——Rust `db_import/writer.rs` 仍绑定秘密列）。
这正是 Phase 10.1 的直接动因。

代码冻结点 `57bbe2e`，证据 run `42627456782`（指纹 `22087920…`），CI 11/11。
🔴 未修（`docs/phase10/09-pr22-review-remediation.md` §12.3）：新存主机需重载列表、损坏
`credential_ref` 退化为空凭据、导出仍带 `syncServiceToken`、SSH key 秘密无消费方。
`DAILY_DRIVER_READY=NO`、`TABBY_REPLACEMENT_READY=NO`（需 7 天真实使用数据）。

### Phase 10.1 - Credential Security Closure ✅ 已合入（PR #23 → `00643e7`），判定 PARTIAL

补上 Phase 10 漏掉的**入口**（不是实现）：秘密列从 Rust SQL 文本中移除（字面 `NULL`，
不是绑定 NULL）、导入秘密三态策略默认 `reject`、源设备引用永不入库、四条导入入口统一、
`syncServiceToken` 字段级白名单、版本化 `CredentialRef`、host/ssh-key 命名空间拆分、
迁移真实调用链、Store 回读、损坏引用 fail-closed、SSH Key 闭环。

独立审查找出并修复三个 P1：DEFECT-1 真实连接路径 `withResolvedCredential` 未 fail-closed
（**测试绿而生产路径红**）、DEFECT-2 SSH Key 部分更新丢一半（**原测试把错误状态断言成正确**）、
DEFECT-3 导入迁移硬编码版本 1 覆盖在用凭据。

门禁：前端 **195 文件 / 1751 项**、Rust **381 项**、source-size **623 文件**、typecheck、
ESLint、cargo fmt 全通过；证据重采 `0fc777fe…`（run `42670402197`）门禁 0；CI 11/11。

`PHASE10_1_SECURITY_VERDICT=PARTIAL`：13 个凭据门禁 12 PASS / 1 PARTIAL
（`SHARE_HOST_CREDENTIAL_PLAINTEXT`，团队共享主机的明文路径属既有产品功能）。
NOT_RUN：真实 GUI 的 Vault/SSH/Jump/SFTP/IME、三平台真机、历史 WAL 与备份明文擦除、
身份迁移、签名/公证；`RUSTSEC-2026-0459` 不可修（sqlx/tauri-plugin-sql 版本链够不到修补版）。

详见 `docs/phase10/10-credential-boundary-adr.md`、`docs/phase10/11-phase10-1-report.md`。

### Phase 10.1.1 - Credential Lifecycle Regression Closure ✅ 已合入（PR #25 → `3deebb4`）

Phase 10.1 合入后的独立审查，目标是**生命周期**（不是写入边界），结论由另一个独立
agent 逐条尝试推翻。

| WP | 结论 | 内容 |
| --- | --- | --- |
| WP2 Import Prepare 补偿 | **CONFIRMED** | `migrateSecretToVault` 在调用方 `try` 之外，`bound` 只在整行成功后 push；准备阶段失败留下无人回收的密文。改为逐 kind 记录并自补偿 |
| WP3 版本解析 | **CONFIRMED**（比题设更严重） | 固定 `10000` 是死代码：`select()` 把失败转 `[]`，解析为「无引用」即**版本 1**。改用 `selectStrict`，读失败与损坏引用一律拒绝 |
| 损坏引用写侧 | **CONFIRMED**（WP4 复审发现） | mapper 交付 `null` + `credentialRefProblem`，`updateHost` 只看前者 → 覆盖密码、私钥无法寻址。DEFECT-1 在写侧的镜像 |
| WP1 Host 部分更新 | **CONFIRMED（函数级）/ DISPROVED（可达性）** | 函数确实丢未重输的 kind，已修复；但两处 `HostDialog` 都没传 `host` prop，**编辑入口根本没接线** |

`HOST_EDIT_UI_WIRED=NO` —— 组件、i18n、`updateHost` 齐备，唯独入口未接线，用户今天
无法编辑已保存的主机。Phase 10.2 必修项。

门禁：前端 **198 文件 / 1776 项**、service 468 项、Rust **381 项**、source-size
**624 文件**、证据门禁 **0 problem**（重采 run `42773465085`）；CI **11/11**。

详见 `docs/phase10/12-phase10-1-1-report.md`。

### Phase 10.2 - Host Management Completion & OpenSSH Import ✅ 已合入（PR #27 → `5a24f9b`）

| 工作包 | 内容 | 测试（先红后绿） |
| --- | --- | --- |
| **A1 主机编辑入口** | 卡片菜单 / 移动端 Sheet / 三种卡片变体接线 `onEdit`；对话框带已有值；保存走 `updateHost` | 10 项 |
| **A2 Vault 首次使用** | 被拒绝时对话框就地提供创建/解锁，成功后自动重试同一 payload | 5 项 |
| **B1 OpenSSH 导入向导** | 选文件/粘贴 → 预览 → 勾选 → 导入 → 逐项结果；预览不写盘，重复项默认不选 | 17 项 |
| **B2 IdentityFile** | 路径进独立列（含 schema 迁移），不再冒充 `privateKey`；连接层明确拒绝 | 4 项 |
| **B3 ProxyJump** | 两遍解析别名 → 候选 id；解析不到标 invalid 并写 warning | 3 项 |

`HOST_EDIT_UI_WIRED=PASS`、`OPENSSH_IMPORT_UI_READY=PASS` 是本轮唯一能升的两项 ——
它们是代码可达性，由组件测试驱动真实交互链路证明。其余 12 项需要真实 GUI / sshd /
硬件，保持 NOT_RUN。

门禁：前端 **204 文件 / 1815 项**、source-size **631 文件**、bundle budget
（total 607→624 KB，initial 仅 +0.16 KB）、证据重采 run `42793219061` 0 problem、
CI **11/11**。

详见 `docs/phase10/13-phase10-2-security-ledger.md`、
`docs/phase10/14-phase10-3-tabby-replacement.md`。

### Phase 10.3 - 真实可达性审查与链路闭环 ✅ 已合入（PR #29 → `cc96381`、PR #31 → `d60ae78`）

五个独立 agent 各追一条链路（UI 入口 → 实际效果，逐跳 `file:line`）：**五条里三条
在审查前不可用**，推翻了 Phase 10.2 的 B2/B3 两项 PASS。

| WP | 内容 |
| --- | --- |
| WP0 审查 | 5 条链路逐跳追踪；发现 5 处产品 P0 |
| 修复 1 | `identityFilePath` 守卫在 `terminal-launcher` early return 之后，从未执行 |
| 修复 2 | `addHost` 丢弃导入计划生成的 id → 每条 ProxyJump 悬空 |
| 修复 3 | ProxyJump fallback 返回不会插入的 duplicate 候选（两处都要改） |
| 修复 4 | 切换认证方式带旧凭据 → 旧密码被当作私钥口令 |
| 修复 5 | 「包含密码」共享零个秘密却报成功 |
| WP1/WP2 | 真实 sshd E2E：IdentityFile、两跳 ProxyJump、跳板不可达不降级 |
| WP3 | 解析器输出 → 真实 sshd 登录（5 项） |
| WP7 | `16-phase10-3-daily-driver-package.md`：7 天验收包、备份恢复、GUI 清单、阻断分级 |

**两处我自己引入的缺陷**（由门禁与 CI 发现）：`scrollIntoView` 未捕获异常（`Errors 1`
单独一行、断言全绿被掩盖）、E2E fixture 的 `/tmp` 在 Linux 被 `StrictModes` 拒绝。

门禁：前端 **211 文件 / 1841 项**（无未捕获错误）、Rust 381、source-size **633**、
bundle budget 613/624 KB、证据重采 run `42829594709` **0 problem**；两 PR 的 CI 均 **11/11**。

判定：`HOST_EDIT_UI_WIRED=PASS`、`OPENSSH_IMPORT_UI_READY=PASS`、
`SHARE_HOST_CREDENTIAL_PLAINTEXT=PASS`；其余 12 项真机验收 NOT_RUN。
`DAILY_DRIVER_READY=NO`、`TABBY_REPLACEMENT_READY=NO`。

详见 `docs/phase10/15-phase10-3-reachability-audit.md`、
`docs/phase10/16-phase10-3-daily-driver-package.md`。

### Phase 10.4 / 10.4.1 - 日用阻断收口 ✅ 已合入（PR #33 → `e234091`）

Phase 10.3 记录的四项「未修」逐条闭合，合并前又做了一次针对性复审。

**10.4 四个工作包**

- ✅ **WP-A Vault 锁定不再消耗重连预算**：`CredentialFailure` 携带 `kind`，
  Classifier 按结构而非文案判断。锁定/未初始化/不可用三种状态各有独立入口。
- ✅ **WP-B 清除凭据 UI**：`updateHost` 自 10.1 起接受 `clearCredential: true`，
  但全仓没有 UI 设置它。用户想「不再存密码」只能删主机、连带丢分组标签。
- ✅ **WP-C 共享空秘密被拒绝**：`shareKindsFor(ref=null, includeCredentials=true)`
  返回 `[]`，整块跳过直接 `toast.success`。勾选「包含密码」却共享 0 个秘密。
  `passphrase_encrypted` 核实后确认 `hosts` 表无 passphrase 列，生产契约无法产生，
  按要求移除产出而非保留无人消费的字段。
- ✅ **WP-D 窄屏 Vault 入口**：侧栏隐藏由宽度驱动，桌面窗口拖窄同样触发；
  More 面板新增 Vaults。
- ✅ 真实 Tauri 应用启动验收（`docs/phase10/17-phase10-4-real-app-launch.md`）：
  隔离 `HOME` 启动 release 二进制、recovery 状态机、bootstrap 链、`hosts` 24 列。

**10.4.1 合并前三项修复**（先红后绿）

- ✅ **清除凭据失败泄漏未处理 rejection**：`void confirm()` +
  `try/finally` 无 `catch` + 调用方 rethrow。先红证据是 vitest `Errors 5`。
- ✅ **Vault 读取失败进入网络重连**：`credential-read-failed` 返回
  `retryable: true`，一次读取失败消耗 5 次重连 + 30 秒计时器（先红：
  `expected 1 times, but got 6 times`）。引入 `TerminalFailureRecovery` 三态
  （`automatic` / `manual` / `after-vault`），只有 `automatic` 允许自动阶梯，
  三处：`start.ts`、`reconnect.ts` 循环、`wake-recovery.ts` host wake。
- ✅ **结构化 kind 未到 UI**：`credentialKind` 已加进 record 与 snapshot，
  但 `use-terminal.ts` 从未读取，header 仍在 `vaultActionFor(errorMessage)` 上
  做字符串匹配，`could not be read` 被映射成 **Unlock**。改为按 kind + status
  决策；`credentialFailureFrom` 不再用 `message.includes` 反推，provider 的
  `state` 作为结构化字段传递。

**本轮自己引入又修掉的三处**

1. `resolveSessionCredential` 的 `if (!resolved.ok) return resolved` ——
   解析器字段叫 `state`、模块叫 `vaultState`，结构相近 **TypeScript 不报错**，
   state 被静默丢弃，所有 Vault 故障在真实路径退化成 `unusable`。
2. `href="#/vaults"` 在 `createBrowserRouter` 下不匹配任何路由，**点击毫无反应**；
   裸 `<a href>` 会整页导航拆掉所有会话。改为保留 `href` +
   `preventDefault()` + `useNavigate()`。
3. source-size 触发三次（`credential-boundary.ts` 352、
   `terminal-pane-header.tsx` 205、`container.tsx` 201），**全部本地发现并拆分**。

**独立审查（未参与开发，逐条尝试推翻）**

| 断言 | 判定 | 处理 |
| --- | --- | --- |
| WP1 | CONFIRMED | — |
| WP2 | PARTIAL | 已补修 |
| WP3 | PARTIAL | 已补修 |

审查找出两处真问题并已修复：`credential-corrupt-reference` **无生产者**
（launcher 对损坏引用抛裸 `Error`，四种损坏仍跑满 5 次退避）；以及**测试未锁住
`recovery` 判定** —— 变异回 `retryable` 后 8/8 仍绿，因为分类器保证两字段对每个
真实失败一致。补 `terminal-recovery-field-contract.test.ts` 用分叉组合
（`retryable: true` + `recovery: 'after-vault'`）钉住契约，三处判定的变异现均变红。

**仍为 PARTIAL**：`credential-missing` 无生产者，兜底分支不可达。保留枚举与 UI
映射（状态真实），**不伪造生产者补测**。

**门禁**：前端 **217 文件 / 1926 项**（`Errors 0`）、Rust **381 passed**、
typecheck、ESLint、source-size **638**、bundle **615.74 / 624 KB**；
证据重采 run `42949968274`（`b561d38`）三平台 success，指纹
**`5caf8efd…`**（旧 `0c43a2f6…`），门禁 **0 problem**；最终 CI `42952974237`
（`0ed6042`）**11/11**。

**判定**：`CLEAR_CREDENTIAL_UNHANDLED_REJECTION=PASS`、
`VAULT_READ_FAILURE_SKIPS_NETWORK_RETRY=PASS`、`CREDENTIAL_KIND_REACHES_UI=PASS`、
`CREDENTIAL_UI_DECIDES_ON_STRUCTURE=PASS`、`VAULT_ACTION_REACHABLE=PASS`；
真实 GUI 的 Vault / SSH / Jump / SFTP / IME / Workspace 恢复全部 **NOT_RUN**。
`DAILY_DRIVER_READY=NO`、`TABBY_REPLACEMENT_READY=NO`。

**停止线**：按任务书，本轮后停止新增 Phase 10.x 功能，下一阶段只做真实 macOS
Daily Driver 验收。详见 `docs/phase10/18-phase10-4-1-pre-merge-review.md`。
### Credential Export / Import Preservation ✅ 已合入（PR #35 → `e710369`）

独立于 Terminal Next 设计的一次修复：三条**现在就存在**的凭据引用关联丢失路径。

先区分三种「丢失」，它们的严重程度差一个数量级：

| 类型 | 含义 | 能否恢复 |
| --- | --- | --- |
| 秘密数据丢失 | Vault 密文被删 | 不能 |
| **引用关联丢失** | 密文还在，行上的指针被抹掉 | 手工可恢复 —— **本轮修的就是这个** |
| 导入后需重新绑定 | 跨设备引用失效，属预期 | 重输一次，只需**被报告** |

本轮**没有一处触碰密文、密钥派生或 `vault.json` 条目**。

**1. 导出静默降级为 null**

`export-sanitize.ts` 的 `parseRef` 在引用解析失败时返回 `null` 并继续导出。原注释的
理由是「unreadable 的诚实描述就是 target 无法重新绑定」—— 那句话对「重新绑定」成立，
对文件不成立：导出→导入之后无法区分「这台主机从来没存过凭据」与「存过一个导出方
读不懂的凭据」。**隐瞒它的备份比没有备份更糟。**

同一模块的 **ssh key 侧完全没有 `credential_ref` 字段** —— 每把导出的 key 都声称
自己没有存储私钥材料，即使它有。

这个模块此前**没有任何测试文件**，这是缺陷长期存在的原因。现在 16 项，含 7 种损坏
形态各自的 fail-closed。新增 `ExportIntegrityError`（携带 hostId / reason / provider，
不回显引用原文）。

**2. replace 导入清除目标设备仍可用的引用**

`HOST_UPDATE` / `SSH_KEY_UPDATE` 无条件写 `credential_ref = ?`，而 `imported_ref_arg`
在文件无 bound ref 时给 `SqlArg::Null`。改为 `COALESCE(?, credential_ref)`，并新增
`preserved_credentials` 计数写进报告。**merge 不受影响**（`upsert` 对已存在的行整行
跳过，有测试钉住）。

**3. 读不懂的引用从未被报告**

`rebind_list` 只在能列出 kinds 时才推送 `NeedsRebind`，而未知 provider 与损坏引用
产生的正是空 kinds —— **这些主机从未出现在重绑提示里**。ssh key 侧更严重：那个循环
完全不看 `credential_ref`，只看明文列，而 vault 化的 key 恰恰没有明文列，所以
**最需要重绑的 key 是唯一不会报出来的**。

**4. Rust 接受前端会拒绝的版本**

前端 `MAX_SUPPORTED_VERSION = 1e9`，Rust 侧没有上限。一个「未来版本」写的引用会被
写进列里，然后同一个应用读不了它。Rust 侧加同名常量并在 `parse_bound_ref` 拒绝。

**5. 依赖安全：`RUSTSEC-2026-0486`（范围外改动）**

advisory-db 在 2026-11-11 更新后 `cargo audit` 从 14 条变 15 条，新增 rustix 的
xattr 零长度缓冲区 unsound。**有修补版**（`>= 1.1.6`），升级 `rustix 1.1.4 → 1.1.6`
修掉，未记入基线绕过。这条超出本轮批准范围，理由是不修 CI 必红。

**门禁**：前端 **219 文件 / 1952 项**、Rust **391 passed**（原 381 + 10 项新测试，
全部在真实 SQLite 与真实 `run_import` 上，不是 parse 纯函数）、typecheck、ESLint、
source-size 641、bundle 616.51/624 KB；证据重采 run `43022343598`（`f8ee8bf`）
指纹 **`8e0e3ffd…`**、门禁 0 problem；CI `43027613259`（`1c42090`）**11/11**。

**判定**：

```
EXPORT_UNKNOWN_REF_FAIL_CLOSED      = PASS
MERGE_PRESERVES_EXISTING_CREDENTIAL = PASS
REPLACE_REQUIRES_EXPLICIT_POLICY    = PARTIAL
UNKNOWN_PROVIDER_REBIND_REPORTED    = PASS
SSH_KEY_REFERENCE_SAFE              = PASS
LEGACY_BACKUP_COMPATIBILITY         = PARTIAL
NO_SECRET_IN_EXPORT                 = PASS
REAL_SQLITE_IMPORT_E2E              = PASS
```

**两项 PARTIAL 的理由**：`REPLACE_REQUIRES_EXPLICIT_POLICY` —— 补「确认替换」对话框
比不补更糟（确认清空 = 删可用凭据；确认仍 COALESCE = 对话框是谎言），须先由 UX-2a
的凭据状态机定义语义；已写进 `docs/design/terminal-next/archive/legacy-drafts/01-credential-keychain-vault.md` §8。
`LEGACY_BACKUP_COMPATIBILITY` —— 改新版本无法改变已发布旧版本的解析行为，能证明的
只是「新版本拒绝 version > 1e9」，不是「旧版本安全」。

**过程记录**：本轮漏跑 `cargo fmt --check`，`Rust quality` 由 CI 抓到失败一次
（`f8ee8bf` 修复），与 Phase 10.2 记录过的「改完没跑全部门禁」同类。另两次证据派发
（`43019078326`、`43019864483`）在采集中途因又改源码而取消 —— 正确顺序是「改完 →
跑完全部门禁 → 不再动源码 → 才派证据」。

**同时**：Terminal Next 的 UX-0 设计文档在 PR #34（分支 `design/terminal-next-ux0`），
仍为 Draft，未实施任何代码。

### Terminal Next UX-1a - Terminal Workspace Shell ✅ 已合入（PR #36 → `4270629`）

目标：把明显偏管理后台的主框架改造成以终端为中心的桌面应用。**只做 shell，
不改 PTY/SSH 核心**；不实施 UX-1b/1c、Keychain、插件运行时或 Rust Rig。

- ✅ **Activity Rail（46px）**：复用 `getVisibleNavItems()` 的 `primary` 层，
  只放终端 + 五个日用目的地。高级入口（teams/logs/known-hosts/vaults）不占槽位
- ✅ **StatusBar（24px）**：只显示有真实来源的值 —— 连接状态来自 session record 的
  `status`、尺寸来自 xterm 自己的 `onResize`、传输数来自 transfer queue。
  **没有编码字段、没有 shell 名**：全应用没有任何一处报告这两个事实
- ✅ **TitleBar 精简**：移除左侧 `WorkspaceSwitcher` 与 SFTP 文字按钮；右侧保留
  `WorkspaceSwitcher variant="vaults"`（它**就是** Vault 入口）+ 传输中徽章 + 命令面板 + 通知
- ✅ **`sidebarVisible` 默认 `false`**：Rail 是常驻导航，详细侧栏是可开的面板
- ✅ **复审三项修复**（先红后绿）：状态栏订阅 xterm `onResize` 而非 `window.resize`；
  布局版本化迁移（`layoutVersion`，只影响 `sidebarVisible`，三个读写边界，恢复字段逐字段透传）；
  去掉顶栏第三处重复的 SFTP 入口
- 🟡 **16 条不变量 13 PASS / 3 NOT_RUN**：INV-5（11 处 `/terminal` 字面量）留 UX-1b，
  INV-13/14（SFTP 绑定与生命周期）留 UX-1c
- 🟡 **真实 GUI NOT_RUN**：本机 `AXIsProcessTrusted: false`，能截图不能点击/键入。
  窗口在 CoreGraphics 列表里实测 `layer=0 alpha=1.0 onscreen=true 1200×800`，
  但被其他窗口遮挡且四条前台化路径全部被权限拒绝（`screencapture -l` 只返回可见像素、
  `osascript activate` 报 -1719、`NSRunningApplication.hide()` 返回 false、
  ScreenCaptureKit 在命令行工具里因无 window server 连接断言崩溃）。
  **上一版的 `03-final.png` 是 `8ceee84` 拍摄的，不冒充为本轮产物**
- ✅ **证据**：源码指纹 `bfe5221a…` → **`f9859207…`**，run `43152440486` 三平台
  全 success（Linux real SSH smoke / Windows PowerShell+cmd / macOS real SSH matrix），
  manifest 绑定 `021ad81`、debug `7ccca2ef…`、release `320a5eb4…`，
  门禁 **0 problem**，未手改旧 manifest
- ✅ **已合入**：PR #36 squash 为 `4270629`，合并前 CI 11/11
- 📋 详见 `docs/design/terminal-next/ux1a-review-fixes.md`

### Terminal Next UX-1b - Connection Explorer ✅ 已合入（PR #37 → `fa6d6c8`）

把 Hosts 的高频连接能力移进 Terminal-first Workspace。

- ✅ **Connection Explorer**：搜索（主机名 + 地址）、收藏、按组展示、最近连接、
  点击即连、行内编辑与收藏切换。加载中 / 读取失败 / 数据库不可用 / 真的没有主机
  四种状态分开，不互相冒充
- ✅ **最近连接只用真实连接记录**：来源是 `connection_logs` 的 `(host_id, started_at)`，
  由 `session.ts` 六条连接路径（local + 五种 ssh 认证）成功时写入，**零 schema 改动**。
  从不用 `hosts.updated_at` 兜底 —— 先红后绿的教训是只测纯函数抓不到这个缺陷
  （回退写在 I/O 包装里），补 `loadRecentHosts` 测试后才变红
- ✅ **单面板左栏**：`AppStore.leftPanel` = `none | explorer | navigation`，
  规则集中在 `left-panel-state.ts`。测试断言**面板计数 ≤ 1**，而不是某个面板存在
- ✅ **INV-5 收敛**：`router/terminal-route.ts` 是唯一判定源。13 处 `/terminal?tab=`
  拼接 → `terminalTabPath()`、5 处 `pathname === '/terminal'` → `isTerminalPath()`；
  **保留**导航目标形式的字面量与 `/terminal?tab=` 深链兼容。
  `terminal-route-literal-guard.test.ts` 读源码树禁止比较式字面量重新出现
- ✅ **连接路径只有一条**：`useConnectToHost` 是唯一实现，Hosts 页委托给它；
  测试用真实 hook 而非 mock
- ✅ **先红后绿三处**：`updated_at` 兜底 1 红；**让 Explorer 成为终端层祖先 → 4/6 红**；
  Rail 回退为纯链接 3 红
- ✅ **16 条不变量 14 PASS / 2 NOT_RUN**：INV-5 从 NOT_RUN 转 PASS；INV-13/14 留 UX-1c
- 门禁：前端 233 文件 / 2095 项、Rust 391、source-size 663、bundle 623.04/628 KB
  （预算 624→628 的实测依据写在 `packages/frontend/scripts/bundle-stats.mjs` 注释里）
- 📋 详见 `docs/design/terminal-next/ux1b-connection-explorer.md`

### Terminal Next UX-1c - Context Dock ✅ 已合入（PR #39 → `c134ba5`）

右栏文件面板 + **两个现在就存在的 SFTP 缺陷**。后者是本轮主要价值 —— 都不是
UX-1c 引入的，但 Dock 让它们从「偶尔」变成「一天几十次」。

- ✅ **INV-13 SFTP 不再跟随 `activeTabId`**：`sftp-container.tsx:31` 原来是
  `activeTab?.hostId`，切标签就静默换服务器 —— 而删除、重命名、上传都打在
  「面板当前显示的那台」上。改为显式 pinned binding（`store/sftp-binding.ts`）：
  pin 优先、首次打开 pin 住当前 tab、切 tab 时给「跟随当前标签」按钮。
  **不持久化**：重启自动连上一台服务器是用户没要求的连接。先红后绿 1 项
- ✅ **INV-14 关闭面板不截断传输**：`use-sftp-remote.ts` 的 cleanup 无条件
  `releaseSession()`，而每个传输都带那个 `sessionId` —— 开面板 → 上传 → 回终端 →
  上传半路失败，错因是应用自己关的连接。改为有 `running`/`queued` 传输时交给
  watcher，最后一个落地才关；`ensureSession` 的 host-switch 释放走同一 guard。
  **原实现上 4 项红**
- ✅ **Context Dock**：`none | sftp`，与左栏同一套单占位者规则；是 `TerminalByUrl`
  的**兄弟**而非祖先；只在 `/terminal`、非移动端；SFTP 组件 lazy 加载；不持久化。
  Rail 的 Files 项改为开 Dock，`/sftp` 路由保留为深链
- ✅ **16 条不变量 16 PASS / 0 NOT_RUN** —— 三轮 Terminal Next 里唯一一次全部闭合
- 门禁：前端 236 文件 / 2121 项、Rust 391、ESLint 0 warning、source-size 672、
  bundle 624.04/628 KB；证据 run `43216612027` 三平台 success，指纹
  `7711e974…` → **`936df33f…`**，门禁 0 problem；CI 11/11
- ✅ **过程中自己引入又修掉**：第一版把释放逻辑同时放进 effect body 与 cleanup，
  切一次 host 触发 **9 次** `createSshSessionPassword`。探针（正常 `create=2 close=[]`）
  定位后修正：body 管「切 host 前释放」，cleanup 只管卸载
- 🟡 **真实 GUI 全部 NOT_RUN**：`AXIsProcessTrusted: false`，且会话运行在 Claude
  桌面应用内、其窗口全屏覆盖，应用窗口拿不到可见像素。
  **`UPLOAD_SURVIVES_DOCK_CLOSE` 自动化能证明的是「会话未被 close」，不是「字节还在流」**
- 📋 详见 `docs/design/terminal-next/ux1c-context-dock.md`

### Terminal Next F0 - 布局决策与 SFTP 生命周期 🟡 Draft PR #44

基线 `main = 1a24eed`，按 `Terminal-Next-v2` 设计包 F0（TN-01 / TN-02）。
两项同时也是独立集成验收报告的 P1 —— 两条独立路径得出同一结论。
详见 `docs/design/terminal-next/f0-layout-sftp-lifecycle.md`。

- ✅ **TN-01 布局决策用真实宽度**：`usePanelLayout()` 原来只传
  `RAIL + SEPARATOR`（52px），从不接收左栏宽度，而 `LeftPanel` 按用户保存的
  `sidebarWidth` 渲染（176–420）。1024px 窗口 + 420px 左栏 + Dock 时预算认为
  78 列够用、**实际只剩 29 列**（下限 60）。新增 `layout-decision.ts` 把算术与
  策略分家：`chooseLayout` 收 `shellWidth`/`leftWidth`/`leftMode`/`rightMode`/`cellWidth`，
  `LeftPresentation` 增加 `drawer`，**24px 滞回带**按 cellWidth 折算成列数
  （只保持「宽裕」的上一决策，已在饿着终端的必须立即降级）；
  `useShellWidth` 用 **ResizeObserver** 观察 shell 容器而非 `window.innerWidth`
  （把已挤压的终端宽度送回去会反馈振荡）。接线为**必填入参**，
  不知道宽度的调用方编译失败
- ✅ **先红**：`layout-decision-regression.test.ts` 把旧实现原样复制为
  `oldDecision()`，断言新旧结果不一致（1240+420px：旧 `allowLeft=true`，实际 54 列）
- ✅ **TN-02 SFTP 注册表随会话释放**：`sftp_connect` 插入 `state.sftp_sessions`，
  但全仓只有 `get`/`insert`/**进程退出 clear**，没有 `remove`；`session_close`
  只清 `SessionManager`，而 `SshConnectionPool::release` 已移除 handle →
  **悬挂引用**。新增 `forget_session` + 泛型 `remove_session_entry`（泛型是为了让
  测试用生产代码调用的同一函数断言键语义，而不是复述标准库），在
  `session_close` 里先释放再移除会话
- ✅ **附带 drop 监听器**：设计包基于 `1a24eed` 快照报 GAP-DRAG-LISTENER，
  核实 main **已修好但零测试**。补 8 项并做**变异验证**（移除 `cancelled` 保护 →
  2 项失败 + 99 个错误，100 次循环全泄漏；恢复后 8/8），覆盖此前最多只测 5 次的
  100 次开关
- 门禁：前端 **243 文件 / 2191 项**（基线 240/2160）、Rust **397**（基线 394）、
  lint 0、typecheck、source-size **675**、bundle 625.22/628 KB。
  source-size 触发两次**均本地发现并拆分**
- 🟡 **GUI 交叉验收 NOT_RUN**：真实二进制启动并截图（`142×43`，Focus 模式，
  该数字来自 xterm `FitAddon` 而非本项目算法），但**合成鼠标点击不生效于
  Tauri webview**、**辅助功能读不到 webview 内部元素**，因此「420px+Dock 同开」
  没有实拍证据。需要能驱动 webview 的 harness，属独立任务
- **判定**：`TN-01_LAYOUT_WIRING=PASS`（单元+接线）、`TN-02_SFTP_REGISTRY=PASS`、
  `TN-02_DROP_LISTENER=PASS`、`F0_EXIT_GATE=PARTIAL`（GAP-SECRETS 与
  GAP-FS-SCOPE 仍在，GUI 未做）
- 本分支**未碰** `Cargo.toml`/`custom-protocol`/`release-*`/证据文件
  （设计包要求不与 PR #43 重叠）

### Terminal Next - 独立集成验收与最终审查 🟡 判定 FAIL（RC 准入）

基线 `main = 1a24eed`，独立 Release Gatekeeper 视角，不采信实现者总结，
每条结论回到源码 `file:line` 与实跑结果。详见
`docs/design/terminal-next/integrated-acceptance-report.md`。

- ✅ **本地全量门禁实跑退出码 0**：前端 240 文件 / 2160 项、Team Server 27/124、
  Rust 391 passed、scripts 398 项、source-size 674、bundle 624.71/628 KB、
  `cargo fmt --check` / `clippy -D warnings` / typecheck / 证据门禁 0 problem
- ✅ **真实 SSH E2E 亲自执行**：3 文件 / **14 项全通过**（真实 OpenSSH fixture），
  覆盖 IdentityFile 登录、两跳 ProxyJump、Vault 解析器→真实 sshd、
  24 MB 字节通路与连接存活
- ✅ **证据链复核有效**：HEAD 实算指纹 = manifest = `8129680b…`（`MATCH: true`）；
  manifest 的 commit `51599bca` 虽非 main 祖先，但与 main 在**全部指纹路径上内容一致**
- 🔴 **本仓库没有 LLM Agent**：`src-tauri/src/agent.rs` 是 **SSH Agent 协议（RFC 4716）**；
  全仓无 `rig-core`/`openai`/`anthropic`/`tool_call`/`composer`；`docs/design/terminal-next/archive/legacy-drafts/04-rust-rig-ai.md` 是 Draft。
  任务书 12 个竞态场景中 8 个、8 项安全检查中 3 项无对象，判 **NOT_APPLICABLE**（非 NOT_RUN）
- 🔴 **P0-1 IPC 秘密读取面**：`vault_get(任意 key)` + `fs:allow-read/write-text-file`
  **无 `fs:scope`** + `sql:allow-*`。`session-lock-safety.md` §3 只记了 plugin-sql，
  未记 `vault_get` 与 fs scope，实际攻击面比该文档更大
- 🔴 **P0-2** updater `pubkey` 仍是 `REPLACE_WITH_TAURI_UPDATER_PUBLIC_KEY`；
  **P0-3** `productName=Termius` / `identifier=com.baicie.termius` 未改
- 🔴 **P1-1 布局预算漏算左侧栏**：`use-panel-layout.ts` 只传 `RAIL+SEPARATOR=52px`，
  实际左栏 176–420px。1024px + 420px 左栏时终端只剩 **33 列**（下限 60）。
  `ux1-acceptance-hardening.md` 的 INV-12「PASS」**不成立**（它只验证了移动端分支）
- 🔴 **P1-2 `sftp_sessions` 无关闭路径**：唯一清理点是 `shutdown.rs:38` 的进程退出；
  每次开 SFTP 留一条悬挂引用（底层 handle 已被 `SshConnectionPool::release` 移除）。
  **零测试覆盖**。与 UX-1i 分支修的前端幂等性是两个不同层的问题
- 🟡 **P1-3 `PRODUCT_SFTP_E2E = NOT_RUN`**：fixture 无 `Subsystem sftp`，
  `sftp-transfer-live.e2e.test.ts` 自己写明「SFTP over the fixture fails for a fixture reason」
- 🟡 **P1-4 `GUI_E2E = NOT_RUN`**：仅 `ux1h-evidence/01-default-workspace.png` 一张静态图
- **判定**：`WORKSPACE_DAILY_DRIVER_READY=PARTIAL`、`SFTP_TRANSFER_SAFE=PARTIAL`、
  `RELEASE_SMALL_READY=PARTIAL`、`CROSS_PLATFORM_READY=PARTIAL`、
  `TERMINAL_NEXT_RC_READY=FAIL`；三项 Agent 判定为 `NOT_APPLICABLE`

### Release Engineering - Updater、身份与原生构建验收 🔴 RC_READY=FAIL

基线 `f5c0434`，Draft PR #43。详见
`docs/design/terminal-next/release-engineering-report.md` 与
`release-engineering-evidence/`（脚本生成的实测 JSON，非手填）。

- ✅ **灰屏根因确证并修复**：`tauri-2.12.5/build.rs:253` 是
  `let dev = !custom_protocol;`，本 crate 的 `[features]` 从来没有
  `custom-protocol`。裸 `cargo build --release` 因此以 dev 模式编译、
  不嵌入 `frontendDist`、JS 从不执行。实验对照：旧 `tauri build` 产物的
  `build/terminal-*/output` 只有 `desktop`、二进制含 102 个 JS 引用、正常；
  旧裸 `cargo build` 含 `dev`、**0 个引用**、灰屏；加
  `--features custom-protocol` 后 102 个引用、正常。
  **默认 feature 仍为空**，`pnpm tauri build` 本就会加它，CI 与发布链路行为不变
- ✅ **修复暴露一条被掩盖的构建依赖**：`--all-features` 现在含 `custom-protocol`，
  `generate_context!` 会真的读 `../dist`，而 `Rust quality` 从不构建前端 →
  `proc macro panicked: The frontendDist ... path doesn't exist`。
  本地复现（移走 `dist/` 即 panic，移回即通过）后，在该 job 里加
  `pnpm install` + `vite build`。不能靠调步骤顺序绕开——不启用该 feature 的
  产物正是灰屏二进制
- ✅ **四变体实测（同一 commit、同一 dist）**：`release` 32.80 MiB、
  `release-strip` 26.82（−18.2%）、`release-lto` 24.46（−25.4%）、
  `release-strip-lto` **21.54 MiB（−34.3%）**，全部 5/5 前端嵌入。
  `release-strip-lto` 与既有 `[profile.release-small]` 配置逐字相同。
  **两条推翻**：LTO 单独优于 strip 单独（此前表述是「LTO 只是锦上添花」）；
  strip+lto 是 −34.3% 而非两者相加。**仅 macOS arm64 测得，不外推**
- ✅ **GUI 真机验收（四个变体全部 PASS）**：隔离 `HOME` 启动，
  `CGWindowListCopyWindowInfo` 取窗口 ID 后 `screencapture -l` 按窗口截图，
  `ps -ax -o pid,ppid` 确认真的拉起 `/bin/zsh`。四张截图均显示
  `Connected · 142×43` 与 shell 提示符
- ⚠️ **差点误判**：第一次截 `release-strip` 是「Rail 在、tab 在、终端空白」，
  像是 strip 特有缺陷。实际是首次启动 8 秒 fallback 空窗
  （`08:17:56.780` startup → `08:17:59.977` fallback-opened，3.2 s）。
  用 `release` 在同条件对照后排除。**后续 GUI 验收必须等过该 deadline**
- ✅ **真实 SFTP 补上 `PRODUCT_SFTP_E2E=NOT_RUN`**：根因两层 ——
  `daemonConfiguration()` 从未写 `Subsystem` 行，且 `authorized_keys` 的
  `command="<wrapper>"` **劫持所有会话**（含 sftp 子系统请求）。新增 opt-in
  `enableSftp`：写 `Subsystem` 行 + wrapper 把 `SSH_ORIGINAL_COMMAND` 交还
  `sftp-server`。新测试 3/3（子系统可用、4 MiB 上传 SHA-256 双侧一致、
  覆盖替换无残留），**既有 21 项 fixture 测试行为不变**
- ✅ **符号配对**：新增 `archive-symbols.mjs`，`dwarfdump --uuid` 验证
  二进制与 dSYM 的 UUID 一致（不匹配的 dSYM 比没符号更糟）。四变体
  `pairingComplete` 全 true。Linux/Windows 显式 `NOT_RUN`
- 🔴 **Updater 策略 A：明确不启用**。`pubkey` 保持占位符不改（当前已 fail-closed）。
  密钥对其实早已存在（`~/.tauri/terminal-updater.key`，真实 minisign key
  `2705CA64B67A87D7`），私钥**从未入过库**。不启用理由：OS 层无签名 →
  更新后 Gatekeeper 拦下 = 应用打不开；身份即将变更；无稳定用户群。
  转 B 的 6 项前置条件写在报告 §2.3
- 🔴 **身份迁移只给方案不执行**。关键发现：**`vault.json` 不在 identifier
  派生路径下**（`vault.rs:939` 用 `dirs::config_dir()/terminal/`），而
  `terminal.db`/`backups/`/`instance.lock`/`.window-state.json`/WebKit/Caches
  全由 `app_config_dir()` 派生。本机实测已有**五个** identifier 目录，
  证明改 identifier 什么都不迁移。8 步迁移时序与 8 处必须同批更新的 CI 断言见报告 §3
- ✅ **六份验收证据已按官方流程重采**：`Cargo.toml` 与
  `terminal-smoke-sshd.mjs` 都在 `FINGERPRINT_PATHS` 内，指纹
  `8129680b…` → `b94a26ee…`。按 `workflow-rules.md` §1 顺序执行：
  冻结源码（`85a5b04`）→ `workflow_dispatch` → run `43400523659` 三平台全 success
  → 下载 → 门禁 0 problem。**未改旧 manifest、未改指纹路径、未手填数字**
- **判定**：`DEVELOPMENT_BUILD_READY=PASS`、`SIGNED_RELEASE_READY=FAIL`、
  `UPDATER_READY=NOT_RUN`、`RELEASE_SMALL_GUI_READY=PASS`、
  `IDENTITY_MIGRATION_READY=NOT_RUN`、`CROSS_PLATFORM_BUILD_READY=PASS`、
  `CROSS_PLATFORM_RUNTIME_READY=PARTIAL`、`RC_READY=FAIL`

### Terminal Next UX-0 - 设计交付 ✅ 已合入（PR #34 → `f576680`）

`docs/design/terminal-next/` 六篇：架构 ADR（含 16 条不变量与两处对设计包的修正）、
凭据/Keychain/Vault、终端工作区五态规格、扩展平台、Rust Rig AI、测试矩阵与回滚。
未实施任何代码。



## 待办事项

### P0 - 必须完成

- [x] ~~实现 SSH 密钥认证后端 (使用 russh-keys)~~ ✅ 已完成
- [x] ~~实现 SFTP 后端功能 (使用 russh-sftp)~~ ✅ 已完成

### P1 - 应该完成

- [x] ~~实现端口转发后端~~ ✅ 已有 `port_forward_*` 与 `-L/-R/SOCKS` 等实现；复杂场景与边界见 `docs/issue.md` Issue #3「待完善」
- [x] ~~清理 Rust 编译警告~~ ✅ `cargo check` 0 警告（2026-05-02 Phase 6.2 / tracing + dead_code 精细化）
- [x] ~~ssh_resize 实际生效~~ ✅ `session_resize`：`LocalSession` 调 `pty.resize`；`SshSession` 发 RFC 4254 `window-change(cols, rows, 0, 0)`（`session/ssh.rs`）

### P2 - 建议完成

- [x] ~~**SSH Agent 作为认证方式连接主机**~~ ✅ 已实现（2026-05-03）：`session_create_ssh_agent` + `SessionService.createSshAgent`；`jump_host.target_auth_type === 'agent'` 正确路由到 `authenticate_with_agent`；Pageant 与实机回归见 Issue #21
- [x] ~~**SSH Agent forwarding 显式启用**~~ ✅ 独立 opt-in 设置、`channel.agent_forward(...)`、handler 授权与连接池模式隔离（2026-08-19）
- [x] ~~实现主机链功能~~ ✅ `session_create_ssh_jump` + `SshSession::new_with_jump`
- [x] ~~**Jump Host certificate**~~ ✅ 跳板端和目标端均复用 OpenSSH certificate 认证并验证证书/私钥输入（2026-08-19）
- [x] ~~命令快速补全~~ ✅ Tab 拦截 + 历史前缀匹配 + 路径补全 + shell 子命令补全（2026-05-03）
- [x] ~~Vault 加密存储~~ ✅ `vault_*` 命令集

### P3 - 未来考虑

- [x] ~~命令面板完善~~ ✅（与 Phase 3 一致；持续小优化不阻塞）
- [x] ~~多工作区~~ ✅
- [x] ~~**跨设备同步**~~ ✅ 存储服务配置 UI 完整（WebDAV/S3/REST）；`StorageManager` + `storage_*` 命令走真实后端；`importDataFromFile()` / `syncToServer()` / `downloadFromServer()` / `previewServerData()` 完整实现；团队视图存储连接配置 UI；S3 后端已接线（2026-05-02）；增量同步 + 离线队列 + 冲突检测（2026-05-03）

---

## 问题追踪

详细问题列表请查看 [docs/issue.md](issue.md)。

### 关键问题

| #   | 问题                   | 严重程度     | 状态                   |
| --- | ---------------------- | ------------ | ---------------------- |
| 1   | SFTP 后端未实现        | 🔴 Critical  | ✅ 已实现 (2026-03-19) |
| 2   | SSH 密钥认证后端未实现 | 🔴 Critical  | ✅ 已实现 (2026-03-19) |
| 3   | 端口转发后端未实现     | 🔴 Critical  | ✅ 已实现 (2026-03-26) |
| 4   | Rust 编译警告需清理    | 🟡 Important | ✅ 已清理 (2026-03-26) |
| 5   | Agent 认证未实现       | 🟡 Important | ✅ 已实现 (2026-03-26) |
| 6   | SSH 证书认证未实现     | 🟡 Important | ✅ 已实现 (2026-03-26) |
| 39  | 跨平台 SSH/串口/PTY 可靠性 | 🟡 Important | ✅ 代码已修复，待实机矩阵 (2026-08-09) |
| 42  | 发布终审的同步、存储、脚本与桌面配置问题 | 🟡 Important | ✅ 本机可验证问题已修复，外部项待验证 (2026-08-10) |
| 43  | 多平台 Release 资产缺失与 Windows Tauri 编译失败 | 🟡 Important | ✅ 已修复并发布 8 个安装包与校验清单 (2026-08-11) |
| 44  | 终端会话生命周期与 React 视图耦合 | 🟡 Important | ✅ 已重构为按 tabId 管理，跨平台交互仍需实机验证 (2026-08-12) |
| 45  | 终端工作台状态割裂、分屏失控与焦点丢失 | 🟡 Important | ✅ 前端交互已重构，真实连接仍待实机矩阵 (2026-08-17) |
| 48  | 终端输入失真、输出失控与生命周期泄漏 | 🔴 High | 🟡 核心链路、macOS Tauri/xterm smoke 与三种 raw-input 协议 case 已通过，人工/跨平台/硬件矩阵待验收 (2026-10-11) |
| 55  | 重连 smoke 未断开独立 SSH session 进程组 | 🔴 High | ✅ 已修复并通过真实 localhost OpenSSH 重连 (2026-08-24) |
| 98  | 首次连接失败不触发任何自动重连 | 🟡 Important | ✅ 已修复并补 3 项回归（真实弱网首连仍待实机） (2026-10-15) |
| 157 | 同步冲突解决的五处 P0 缺陷（CAS 绕过、敏感数据覆盖、假成功、REMOTE 未落盘、版本协议不一致） | 🔴 Critical | ✅ 已修复并通过双客户端真实 PG 回归 80 项 (2026-11-02) |
| 158 | 安全 CI 是诊断 job 且只覆盖 vulnerabilities 一类 | 🔴 High | ✅ 已改为阻塞门禁，覆盖四类，基线 13 条 (2026-11-02) |
| 159 | 验收证据门禁从未进入 CI，证据可描述旧代码而全绿 | 🔴 High | ✅ 已接入阻塞步骤；6 份证据待重采 (2026-11-02) |

---

## 数据库表结构

### hosts 表

```sql
CREATE TABLE hosts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  hostname TEXT NOT NULL,
  port INTEGER DEFAULT 22,
  username TEXT NOT NULL,
  auth_type TEXT DEFAULT 'password',
  password TEXT,
  private_key TEXT,
  certificate TEXT,
  group_id TEXT,
  is_favorite INTEGER DEFAULT 0,
  color TEXT,
  tags TEXT,
  port_forwards TEXT,
  startup_command TEXT,
  environment TEXT,
  jump_host_id TEXT,
  jump_host_auth_type TEXT,
  created_at INTEGER,
  updated_at INTEGER
);
```

### groups 表

```sql
CREATE TABLE groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  parent_id TEXT,
  color TEXT,
  inherit_settings INTEGER DEFAULT 1,
  settings TEXT,
  "order" INTEGER DEFAULT 0
);
```

### command_history 表

```sql
CREATE TABLE command_history (
  id TEXT PRIMARY KEY,
  command TEXT NOT NULL,
  session_id TEXT,
  created_at INTEGER
);
```

### snippets / snippet_packages 表

```sql
CREATE TABLE snippet_packages (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  created_at INTEGER
);

CREATE TABLE snippets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  script TEXT NOT NULL,
  package_id TEXT,
  created_at INTEGER
);
```

### settings 表

```sql
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
```

### known_hosts 表

```sql
CREATE TABLE known_hosts (
  id TEXT PRIMARY KEY,
  hostname TEXT NOT NULL,
  port INTEGER DEFAULT 22,
  fingerprint TEXT NOT NULL,
  created_at INTEGER
);
```

### teams / team_members / team_shared_hosts 表（团队协作）

```sql
CREATE TABLE teams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  mode TEXT DEFAULT 'local',
  endpoint TEXT,
  api_token TEXT,
  auto_sync INTEGER DEFAULT 0,
  created_at INTEGER,
  updated_at INTEGER
);

CREATE TABLE team_members (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT,
  user_email TEXT,
  role TEXT DEFAULT 'member',
  joined_at INTEGER,
  UNIQUE(team_id, user_id)
);

CREATE TABLE team_shared_hosts (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  host_data TEXT NOT NULL,
  shared_by TEXT NOT NULL,
  permission TEXT DEFAULT 'readonly',
  created_at INTEGER
);

CREATE TABLE team_shared_snippets (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  snippet_data TEXT NOT NULL,
  shared_by TEXT NOT NULL,
  permission TEXT DEFAULT 'readonly',
  created_at INTEGER
);

CREATE TABLE team_invites (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  type TEXT NOT NULL,
  code TEXT UNIQUE,
  link_token TEXT UNIQUE,
  email TEXT,
  role TEXT DEFAULT 'member',
  created_by TEXT NOT NULL,
  expires_at INTEGER,
  used_at INTEGER,
  created_at INTEGER
);

CREATE TABLE team_audit_logs (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT,
  host_name TEXT,
  action TEXT NOT NULL,
  details TEXT,
  created_at INTEGER
);

CREATE TABLE sync_queue (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  team_id TEXT NOT NULL,
  type TEXT NOT NULL,
  resource TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  data TEXT,
  status TEXT DEFAULT 'pending',
  retry_count INTEGER DEFAULT 0,
  error TEXT,
  created_at INTEGER,
  synced_at INTEGER
);

CREATE TABLE user_profile (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER,
  updated_at INTEGER
);
```

---

## Team Server (NestJS 后端)

团队协作服务端，位于 `packages/team-server/` 目录。

### 技术栈

| 层级     | 技术            |
| -------- | --------------- |
| 框架     | NestJS 11.x     |
| ORM      | Prisma 7.x      |
| 数据库   | PostgreSQL 16   |
| API 文档 | Swagger/OpenAPI |
| 容器     | Docker          |

**数据模型与迁移**：Prisma schema 共 8 个 model（`User`、`ApiToken`、`Team`、`TeamMember`、`Share`、`AuditLog`、`Invite`、`SyncQueue`）；`packages/team-server/prisma/migrations/` 下现有 **3 个迁移**——`init`、`sync_queue_processing_token`、`share_team_updated_index`。最后一个是 Phase 7 新增的 `CREATE INDEX "Share_teamId_updatedAt_idx" ON "Share"("teamId","updatedAt")`，用于团队共享列表按 `updatedAt` 排序时的扫描收敛。前端 SQLite 的表结构见下方「数据库表结构」，两套 schema 相互独立

### 部署指南

详细部署说明请参考 `docs/team-server-deploy.md`，包含：

- Docker Compose 快速部署
- 生产环境配置（资源限制、备份策略）
- Nginx / Caddy 反向代理配置
- 数据库维护（备份、恢复、迁移）
- 安全加固清单（TLS、限流、网络隔离）
- 故障排查指南

### 启动方式

```bash
cd packages/team-server

# Docker 部署 (推荐)
docker compose up -d

# 本地开发
pnpm install --frozen-lockfile
pnpm exec prisma generate
pnpm exec prisma migrate dev
pnpm start:dev
```

### 前端连接

前端通过 `src/service/team-api.ts` 连接服务端：

```typescript
import { teamApi } from '@/service/team-api'

// 配置 API
teamApi.configure('http://localhost:3000', 'your-api-token', 'user-id')

// 使用 API
const response = await teamApi.listTeams()
```

在设置对话框中配置服务端地址和 API Token。配置成功后会自动同步团队数据。

### API 端点

以下前缀均位于 `/api/v1` 下，例如注册接口为
`POST /api/v1/auth/register`。

| 模块 | 前缀                 | 方法   | 端点        | 说明             |
| ---- | -------------------- | ------ | ----------- | ---------------- |
| 认证 | /auth                | POST   | /register   | 按 closed/token/open 策略注册用户 |
| 认证 | /auth                | POST   | /tokens     | 创建 API Token   |
| 认证 | /auth                | GET    | /tokens     | 获取 Token 列表  |
| 认证 | /auth                | DELETE | /tokens/:id | 撤销 Token       |
| 团队 | /teams               | GET    | /           | 获取我的团队     |
| 团队 | /teams               | POST   | /           | 创建团队         |
| 团队 | /teams               | GET    | /:id        | 获取团队详情     |
| 团队 | /teams               | PUT    | /:id        | 更新团队         |
| 团队 | /teams               | DELETE | /:id        | 删除团队         |
| 成员 | /teams/:id/members   | GET    | /           | 获取成员列表     |
| 成员 | /teams/:id/members   | POST   | /           | 添加成员         |
| 成员 | /teams/:id/members   | PUT    | /:memberId  | 更新角色         |
| 成员 | /teams/:id/members   | DELETE | /:memberId  | 移除成员         |
| 共享 | /teams/:id/shares    | GET    | /           | 获取共享列表     |
| 共享 | /teams/:id/shares    | POST   | /           | 创建共享         |
| 共享 | /teams/:id/shares    | PUT    | /:shareId   | 更新权限         |
| 共享 | /teams/:id/shares    | DELETE | /:shareId   | 删除共享         |
| 邀请 | /teams/:id/invites   | POST   | /           | 创建邀请         |
| 邀请 | /teams/:id/invites   | GET    | /           | 获取邀请列表     |
| 邀请 | /invites/join        | POST   | /           | 通过邀请码加入   |
| 邀请 | /invites/link/:token | GET    | /           | 获取链接邀请信息 |
| 审计 | /teams/:id/audit     | GET    | /           | 获取审计日志     |
| 同步 | /sync                | GET    | /           | 获取增量更新     |
| 同步 | /sync                | POST   | /           | 推送本地更改     |

---

### Phase V - Final Qualification 🟡 本机自动化收口完成

- PR #214 已 squash 合并为 `2feec5f7`；最新 main 基线 19/19 required checks 全绿。
- 恢复链路拆为 runner 管理的 Stage A/Stage B；本机 macOS 新进程 GUI、Snippet、
  reconnect policy、fixture identity key 与真实 SSH 命令全部 PASS。
- 删除 `EXPECTED_TEARDOWN`；非零退出不再有宽恕路径。
- Renderer 引入独立 health state 与有界初始化；两 Host SFTP 隔离和 DDQ12
  flood 期间 split/resize/ratio 均在本机真实 PASS。
- GUI soak 改为 deadline-driven、Windows 可运行；30m 与 2h 三平台全部 PASS。
- 六份正式证据已在 fingerprint `044155f1…` 上重采，qualification 门禁 6/6 PASS。
- 剩余：8h soak（需自托管长时 runner）、Windows NSIS A→B、签名、reset-to-default
  真机点击与两项人工验收。

---

### Phase VI - Release Delivery & Operational Acceptance 🟡 自动化 27/27 完成，外部交付项待补

- PR #216 合并为 `83e4d4fa`；required checks 与三平台 GUI 全绿。
- `RESET_TO_DEFAULT` 真机完成：三平台 84/84 用例通过，18 PASS / 7 PARTIAL / 0 FAIL；
  Reset 双字段、单字段、未保存取消与 Stage A/B 真进程重启全部 PASS。
- SQLite 用 `json_type` + `Object.hasOwn` 区分 absent / null / 空串 / 0 / 默认数值。
- 新增 Windows 环境 preflight；共享 runner 正确 fail-closed，真实安装升级仍缺
  一次性 Windows 环境。
- 8h soak、签名发布、Windows 安装升级与两项人工验收保持
  `NOT_RUN / BLOCKED_EXTERNAL`。
- readiness matrix：**27 PASS / 6 NOT_RUN**；当前环境可执行 **27/27 = 100%**，
  全部正式验收 **27/33 = 81.8%**。
- 最终报告：`docs/design/terminal-next/57-phase-vi-release-delivery.md`。

---

_文档更新时间: 2026-12-03 (Phase VI：RESET_TO_DEFAULT 三平台真实 GUI 与真进程重启 PASS；Windows 环境 preflight 完成；8h、Windows 安装升级、签名和人工验收仍为外部/未运行项)_
