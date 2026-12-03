# 内置扩展、AI 上下文审批与 Server Inspector

**实施规格 · 2026-12-03 · 基线 `f0bdfb04`**。三类可选能力共享单占位右 Dock。它们的加载、失败、禁用和关闭均以终端可以继续输入为回归条件。原始规格见 [06](06-ux3-extension-platform.md) 与 [07](07-ux4-ai-inspector.md)。

## 可信内置扩展

沿用 [Registry](../../../packages/frontend/src/features/extensions/extension-registry.ts)、[Gateway](../../../packages/frontend/src/features/extensions/capability-gateway.ts)、[Snippet 扩展](../../../packages/frontend/src/features/extensions/snippet-dock-extension.ts)。Manifest 只引用编译期注册的视图/工厂，声明 API version、支持平台、capabilities 和 contribution ID。Settings 显示开关、失败原因、Retry 与清理诊断。Palette、Terminal context menu、右 Dock 只在激活代际内展示对应入口。

1. 启用分配新 generation；每个 command、menu、view、timer、listener、异步任务都归该 generation 的 Disposable。重复启用幂等，重复 ID、异常或超时回收已分配项。
2. 停用先使旧 generation 失效，再释放资源、关闭该扩展占用的 Dock、把焦点交回活动 Pane。设置持久化失败回到上次持久状态并提示原因。旧异步回调不得清除后来一次激活的资源。
3. “保存选区为 Snippet”从活动 Pane 获取 selection ID 和文本快照。用户通过菜单进入 Snippet 草稿，命名、编辑、选择分组后显式保存。取消无数据库副作用；变量未填时“插入”需补齐，命令执行仍走原 Snippet 产品确认路径。
4. 保留可信 UI 的类型化权限检查。涉及 Rust 的领域操作在后端复核资源/会话身份；SDK 只接收命名意图和有限结果。若引入 Rust `ExtensionIntent`，主窗口登记固定扩展 ID、generation 与 capability 集；接受只读事件或经确认的具体意图，停用立即撤销授权。Manifest 声明和 JS 类型都不能代替 Rust 校验。v0 不提供动态代码加载和通用 IPC 透传。

**验收**：继续使用 `e2e-05-snippet-workflow`；验证一次真实选区→草稿→保存→SQLite 重启读回。禁用期间旧菜单/命令不可触发，启停 100 轮后 listener/command 数回到基线，最初的 PTY 仍能回显，后台传输仍归原任务。Core 独立通过 feature-off 构建和启动。

## AI 的“选中、编辑、确认、发送”

生产链为 [AiDock](../../../packages/frontend/src/layout/ai-dock-view.tsx) → [buildContext](../../../packages/frontend/src/features/ai/context-review.ts) → [AiRunner](../../../packages/frontend/src/features/ai/ai-runner.ts) → [Rust generate](../../../src-tauri/src/ai/mod.rs)。已存在的四个动作是解释选区、解释错误、摘要输出、命令草稿。每个动作只消费用户明确选择的片段。模型 Profile 的设置入口继续管理 endpoint、model、启用状态、采样/超时和安全引用；显示公开字段和 key 是否已设置。

| 用户动作 / 事件 | 界面和内存变化 | 外部副作用 |
| --- | --- | --- |
| 打开、选目标或更换选区 | 显示动作、来源 Host/Tab、选中范围、Profile、模型、目的地址。未知来源如实标注，缺选择或不可用 profile 给出可执行的入口 | 读取公开配置；无模型请求 |
| 编辑本次待发送文本 | 原始选择冻结在当前编辑态。用 shadcn Textarea 支持键盘、删除、替换、全部清空和恢复原选择。显示最终文本、UTF-8 字节数、64 KiB 上限和脱敏提示 | 只改本次内存草稿；不写历史、剪贴板或 profile |
| 点击“确认并发送” | 对最终文本及目标构造不可变审批快照，同步进入提交中，禁用双击 | 仅一次 `ai_generate`；只传最终文本与绑定元数据。原文、删去的片段和编辑轨迹不进 IPC 或请求 |
| 取消、超时、鉴权失败、限流、流被截断 | 分别显示 cancelled、timeout、需检查 key、限流或不完整结果。部分结果可见并标记未完成。Retry 返回审阅、领取新 ID | 取消只作用于该 request；迟到 chunk 和终态不能替换新 run |
| 切 tab/pane、重连、改变动作/选区、修改 endpoint 或模型 | 旧审批失效，原结果带原目标并标 stale；如需向新目标发送，重新预览。关闭草稿释放原选区和编辑内容 | 关闭正在运行的 Dock 时取消模型请求；保留当前进程内按 run ID 区分的终态，清除未发送草稿 |
| 完成 | 解释/摘要可复制；命令草稿显示完整文本、目标与风险提示，可复制或另存 Snippet | 写入 Snippet 必须有单独保存动作。模型响应只作为文本展示，不能触发 Shell 或下一步工具 |

**编辑与摘要协议**。UI 用一次全范围替换 `{start:0,end:source.length,replacement:draft}` 即可复用现有编辑函数；局部遮盖也可用相对于原始 UTF-16 字符序列的不重叠区间。拒绝越界、切断代理对和非法 Unicode。最终有效字节数以 UTF-8 计算；空或超限可继续编辑。组字期间 Enter 只交给 IME。原文与最终稿同屏有显式标签；确认按钮旁展示的是最终稿。

`contentSha256` 在当前 TS 和 Rust 中实际为四路 32 位摘要。新协议按设计统一为真正的 **SHA-256(UTF-8 最终字节)**，64 位小写十六进制。异步摘要必须绑定编辑 revision，计算中禁用确认，旧结果丢弃。TS 用 Web Crypto，Rust 复用项目已有 SHA-256 实现。前后端取同一 ASCII/CJK/emoji/换行固定向量；不做 trim、换行或 Unicode 归一化。审批是进程内短命数据，升级清空旧草稿；协议版本不符拒绝并提示重新打开，禁止对持久凭据引用或证据 fingerprint 做格式替换。

**目的地绑定**。目标审批至少绑定 `runId/selectionId, tab/pane/backendSessionId, hostId, action, profileId, endpoint, model, contentDigest`。前端按提交前实时活动 Pane/选区重新校验；切换后旧点击无效。Rust 继续按 profileId 重读数据，比较本次批准的规范化 endpoint 和模型与后端行，使用校验过的同一份配置快照建立请求。相同 profile ID 被编辑也要求重新批准。用户看到完整非秘密目的地址；拒绝含 userinfo、秘密查询参数的地址，远端必须 HTTPS，回环 HTTP 按既有 endpoint 规则；重定向不得携带 key 或正文跨目的地。审批字段不能覆盖后端存储的地址或 key。禁止日志记录正文、编辑历史、Authorization 或回复原文。

**验证**：使用合成文本（普通行、测试秘密、中文、emoji、CRLF）实际点击遮盖、编辑、确认。本地受控 HTTP 捕获的上下文逐字等于最终稿，被删的哨兵在请求、错误、SQLite 和 artifacts 中均缺席。验收同时覆盖双击、64 KiB 边界、切换同一 Tab 的后台 session、同 ID 改 endpoint、取消后迟到响应、模型连接中断。真实模型使用获准的测试 profile 和非敏感片段记录 run ID、模型及成功/失败状态；受控 HTTP 的 401/429/超时记录与真实 provider 的成功回答分别保存。feature-off 用 [隔离脚本](../../../scripts/check-ai-isolation.mjs) 检查；无模型的用户仍可独立完成 Core 验收。

## Inspector 的平台边界与采样

复用 [探测协调器](../../../packages/frontend/src/features/inspector/inspector-probe.ts)、[exec 桥](../../../packages/frontend/src/features/inspector/tauri-inspector-exec.ts) 和 [指标解析](../../../packages/frontend/src/features/inspector/server-inspector.ts)。现有 Linux/macOS 命令和 `session_exec` 独立通道保留，Windows 远端目前显示 unsupported；Windows 上运行客户端连接 Linux 主机仍按 Linux 协议处理。要实现蓝图中的 Windows 远端支持，作为单独切片加入类型化只读入口。

- 新入口接受 `{sessionId, requestId, probeKind}`，Rust 从当前会话取 Host 身份，按固定枚举选择探测方法。默认用现有 POSIX 能力检测；识别失败时只在明确选择 Windows 探测时运行固定的 PowerShell 系统信息读取，返回带版本的有限 JSON。拒绝用户命令片段、服务器字符串拼接、写操作和任意路径。未知 shell/无 PowerShell 可继续显示 unavailable。
- 结果包含 Host、backend session、平台、observedAt、ttlMs、source、samplingWindow、每项指标的值/单位/缺失原因。OS、uptime、可用内存、总内存和根卷/系统卷使用量各自取真实数据；仅在真实双样本 CPU 计数和间隔可得时给 CPU 百分比。Windows 的 load average 显示不支持，不能从 CPU 换算。结果缺一项仍可显示其余项。
- 同一会话最多一笔刷新；切 Host、重连、关闭时按本次 request/exec ID 取消，避免全局“最后一次 exec”取消到另一个会话。捕获 `hostId + backendSessionId + generation`，返回时三者必须匹配；60 秒边界显示 stale，刷新失败保留带时间的旧结果。窗口隐藏/关闭时停止计时与采样。后端对执行、返回字节数和解析均设界限，超时只关闭本次 exec channel。
- 三个目标 OS 单独验收。用真实 SSH fixture 验证进面板→手动刷新→可和主机独立读数比对→关闭→同一交互终端回显；并测无权限、缺工具、超时、A/B 快速切换、一小时反复开关的计时器/通道数。Windows 以远端 Windows OpenSSH 和实际 shell 为证据，缺设备标明平台；端到端用例与已有 Rust 通道测试分别记录。
