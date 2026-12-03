# ds4.1-f 实施任务与交付验收

**实施计划 · 2026-12-03 · 基线 `f0bdfb04`**。任务号只用于交接；下表描述待实现行为或需复核的既有行为。历史发布要求 ID 及其 verdict 继续由 [readiness-matrix.json](readiness-matrix.json) 管理。

## 实现者的起始指令

> 阅读项目 AGENTS.md、Terminal Next 的 README 和 58，然后领取下表中一个依赖已满足的任务。打开对应专题和表中生产入口，先核对当前分支已有行为。已有实现优先用现成测试证明；缺行为先写能暴露该差异的测试，再接入真实用户入口。交付时报告任务号、改动、运行环境、测试命令与结果、未运行项和回滚办法。外部测试只使用专用 fixture 和获准环境。

将 **L1** 作为第一次交接。不涉及同一文件的 A1、W1、C1、X1、I1 可独立领取。L、C、A 是不同能力线；同一条线涉及 schema、序列化或公共 UI 的变更按表顺序集成。每完成一个可用切片，更新项目进度、待办及相关问题，保留前一个可运行版本。

## 可执行任务表

前端路径从 `packages/frontend/src/` 起算，Rust 路径从 `src-tauri/src/` 起算。验证栏给出最小观察点，命令和验收层级见下文。

### 工作台与日志

按 [59](59-workbench-and-logs.md) 的页面表、来源和查询合同实现。

| ID | 依赖 | 用户可见交付 / 生产入口 | 验证 |
| --- | --- | --- | --- |
| L1 | — | 在 `service/database/connection-logs.ts` 与 `view/app-logs/index.tsx` 接稳定游标和加载更多，保留收藏/删除 | 真实 SQLite 插入 251 行含重复时间戳；3 页无遗漏/重复，清理保留收藏 |
| L2 | L1 | 将队列和安全 App 事件接入日志来源选择；`store/transfer-queue.ts`、`utils/logger` | A/B 同名文件独立，重试不覆盖前次失败；内存上限、禁用和卸载订阅可测 |
| L3 | L2 | 添加 Session 显式查看与来源过滤、虚拟列表、Follow；复用当前 xterm 实例的显示行 | 两 Pane 分别产生不同标记；切目标丢弃旧行，滚动暂停，关闭后 ACK/PTY 正常 |
| L4 | L3 | 日志详情、再脱敏、复制与快照导出；保留当前系统文件对话框 | 导出选行数正确，过滤与导出并发新增不混入；秘密哨兵缺席，取消保留原文件 |
| W1 | — | 对照图 01/04/05 核对 Shell、双 Pane、SFTP，按实际差异修改 `layout`、`view/sftp` | 三种窗口采样实际 cols；窄→宽、手工关闭、两 Host SHA、后台 shell 回显 |
| W2 | W1 | 图 02 的 Host 详情、分组和批量管理；`features/connection-explorer`、`view/hosts` | 点击预览不建连；相同显示名按 ID 处理，权限/局部失败不误删或丢选择 |
| W3 | W1 | 图 09/10 设置定位、命令索引与可用条件；`view/settings`、`components/command-palette` | 保留旧深链和动作；输入法选字不执行、危险动作仅确认一次，重启读回设置 |
| W4 | W1,W2,W3,C1,L4 | 对照 03 的尺寸与图 01～06、09～10 验收 Core 工作台，逐项修复视觉偏差 | 八个画面逐一记录截图、平台缩放、窄窗和空/错态；Windows 参考图缺失如实记录 |

### 凭据与迁移

按 [60](60-credentials-and-migration.md) 的状态和恢复表实现。平台适配器分别在各自 `cfg` 模块接同一套 Rust 合同，测试后端只存在于测试环境。

| ID | 依赖 | 用户可见交付 / 生产入口 | 验证 |
| --- | --- | --- | --- |
| C1 | — | Host 表单 Summary 与独立 Test Connection；复用正式 launcher 的身份/信任检查、一次性凭据 | 隔离 sshd 成功、拒绝、跳板失败及取消；无 Host/Recent 写入与残留 Tab/Session |
| C2 | — | 扩展现有 TS/Rust ref 解析与不可用原因，保留旧 Vault 省略 version 的语义 | 一份 fixture 贯穿 Host、Key、Model 和导入，未知/损坏/未实现/不存在可区分 |
| C3 | C2 | 建 Rust 领域消费边界和单资源 journal；先用测试 provider 完成跨存储迁移闭环 | 每个停止点中断并重试；并发保存与清除只提交一个有效新值，旧资料可读 |
| C4 | C3 | macOS Keychain 适配；Settings 显示此设备上的真实可用状态 | 专用钥匙串/用户中创建、拒绝、重启及签名候选升级读回 |
| C5 | C3 | Windows Credential Manager 适配及长私钥分块 | 单块/跨块边界、中断、重试、用户隔离；一次性 Windows 环境升级读回 |
| C6 | C3 | Linux Secret Service 适配与 prompt 生命周期 | 隔离 bus/collection 中锁定、拒绝、恢复、重复匹配和进程重启 |
| C7 | C3 | 在 Host/Key、模型设置和现有消费命令接入选择、重绑与显式迁移。按单平台交付时另需该适配器可用 | 改密、换认证、认证成功后保存、断开重试、模型 key 真实消费；默认 Vault 和旧行不变 |
| C8 | C7 | 完成导入预览、替换冲突、备份恢复和降级，接 `db_import` 与现有恢复入口 | 同机/异机、同 ID 异目标、未知 ref、旧版遇新 ref 均有明确结果；测试凭据不进入导出 |

### 扩展与可选智能

按 [61](61-extensions-ai-inspector.md) 的审批、探测和资源所有权实现。

| ID | 依赖 | 用户可见交付 / 生产入口 | 验证 |
| --- | --- | --- | --- |
| X1 | — | 核对 `features/extensions` 与 Snippet 从启用到草稿保存的完整链路；只修可复现缺口 | 三平台 e2e-05，停用和迟到激活不留入口/资源，关闭后同 PTY 继续回显 |
| X2 | X1 | 审查 Registry、SDK 和实际 IPC 调用点；将需要跨边界的内置功能绑定到明确的命名意图，对无跨边界调用的能力保留本地实现 | 无声明、停用代际、错误会话、重放审批均拒绝；验证扩展 API 无通用 SQL、FS、Secret、PTY 入口 |
| A1 | — | 在 `layout/ai-dock-view.tsx` 接可编辑预览、IME、原文恢复、最终字节数和错误态 | 组件测试删改哨兵、中日韩/emoji、空/超限；提交前无 IPC，请求中没有编辑轨迹 |
| A2 | A1 | 同步更新 `features/ai` 和 Rust `ai` 审批协议，绑定 SHA-256、发送目标及会话代际 | UTF-8 KAT 两端一致；同 ID 改 endpoint、断线重连、重复点击均不误发；受控 HTTP 捕获准确正文 |
| A3 | A2 | 串起四类动作、取消、重试、草稿保存及可选构建；使用 `ai-dock-result.tsx` 和现有 profile 设置 | 受控流错误分类、feature-off、GUI 保存 Snippet；另用获准真实模型完成 S5，记录独立结果 |
| I1 | — | 收窄 Inspector 为固定 probe 意图，取消绑定具体 exec ID；现有 Linux/macOS 面板补来源、单位、时间与缺项 | 真实 sshd 独立读数，切 A→B、TTL、关闭/超时后两边交互 shell 均可继续使用 |
| I2 | I1 | Windows 远端能力检测和固定只读采样；与 Windows 客户端资格分别报告 | 实际 Windows OpenSSH、缺 PowerShell、权限拒绝、未知 OS；逐指标读回与独立读数比对 |

### 兼容、集成与发布

| ID | 依赖 | 交付 | 验证 |
| --- | --- | --- | --- |
| D1 | W2,W3,C1 | 对改动过的配置、布局、导入、备份和升级路径执行兼容矩阵；Team/Sync、转发、Known Hosts、串口保留原工作流 | 旧库→当前→回退，保留字段/布局/Vault；被拒绝的迁移不修改原数据。macOS 的单实例/schema 超时须在候选上单列 |
| V1 | A3,I2,X2 | 可选智能版本补图 07/08 的视觉验收、真实模型/远端资格与禁用回归 | 与 W4 合起来覆盖十张图；缺设备按平台记未运行，Core 仍可单独验收 |
| D2 | W4,D1,X2 | 冻结 Core 候选，跑三平台 GUI、当前源码证据、性能和人工试用。未交付的平台能力在构建中显式不可用 | 按下表运行长时、升级和人工验收，签名两项由 D3 取证；旧证据只在满足源指纹绑定规则时可沿用。含可选智能的版本另需 V1；含系统 Provider 的版本另需 C7、C8 及每个宣称支持的 C4～C6 平台结果 |
| D3 | D2 | 按选定分发身份构建签名产物、生成 manifest，验证安装、更新、回退 | 版本、SHA、签名人、时间戳/公证、updater 公钥和签名链全部匹配；验签失败保留旧版本 |

D2 冻结可进入内部试用的新 Core 候选；D3 使用同一候选源码和可核对的资产映射完成签名两项，实际分发包有改动时复验相应场景。现有 Phase VI 包仍可独立进行真人试用；既有内部 RC 判定继续引用其本身的 SHA。L1～L4、A1～A3、C2～C8 分别以“导出实际文件”“实际批准的正文到达指定端点”“重启后按 ref 成功使用正确凭据”作集成检查点。新后端逐平台启用，未通过平台资格的构建继续使用 Vault。

## 运行和取证

从仓库根执行。Node/pnpm 版本按根 package.json 的 engines 和 packageManager。新增测试就近放在对应 TS 模块、Rust 模块或 `e2e/gui/specs`；表中合成案例属于接下来实现时的新增断言。

```bash
pnpm dev:frontend
pnpm dev
pnpm --filter=@terminal/frontend test src/features/ai/context-review.test.ts
pnpm --filter=@terminal/frontend test src/service/credential-provider-registry.test.ts
pnpm typecheck
pnpm lint
pnpm --filter=@terminal/frontend build:budget
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib --features ai
node scripts/check-ai-isolation.mjs
pnpm verify:sftp-command
node scripts/run-gui-e2e.mjs --spec ./specs/e2e-05-snippet-workflow.e2e.mjs
pnpm verify
node scripts/check-verification-evidence.mjs --mode=qualification
node scripts/render-readiness-matrix.mjs --check
```

两条 dev 命令分别启动 Web 预览和完整桌面应用，按需选一个。对 SSH/SFTP 的真实 GUI 使用仓库现行的 [原生 GUI workflow](../../../.github/workflows/native-gui-e2e.yml) 的专用 profile 和 sshd fixture 配置；单跑有依赖的 Stage A/B 时按同一套 runner 的次序。按 [09 的四级验收](09-test-acceptance-release.md)，Level 1 用 Vitest/原生单测检查 UI 和状态；Level 2 用 SQLite、真实 sshd、受控 HTTP 与隔离系统存储；Level 3 用实际 WebView 和输入设备；Level 4 用真实安装包升级与回退。

每次结果记录 `taskId, sourceCommit, platform, testCase, expected, observed, verdict, evidencePath`；涉及二进制时附构建配置、source fingerprint、binary/installer SHA、run 与 invocation ID。用例跳过、人工无法操作、某平台不可用各写实际原因。发布证据冻结和重采遵循 [workflow-rules](../../release/workflow-rules.md)。最终改动有 P0、未处置的 P1、数据丢失、认证串 Host 或明文泄漏时停止对应准入，保留失败现场的脱敏证据并从该切片回滚。

## 发布的六项外部或人工证据

| 现有要求 ID | 负责角色 / 前置 | 可接受的完成记录 |
| --- | --- | --- |
| GUI_SOAK_8H | 长时桌面 runner | 同一进程连续 28,800,000 ms 有效负载，保留进程身份、采样完整性和资源曲线。[运行约束](phase-vi/gui-soak-8h.md) |
| WINDOWS_INSTALL_UPGRADE | Windows 验证者，一次性 VM/专用测试用户，预检准入 | A 包到本次冻结 B 的真实 NSIS 安装、重启、字段级与 GUI 使用记录。[Windows 资格](phase-vi/windows-release-qualification.md) |
| INSTALLER_IDENTITY_CONSISTENCY | 构建负责人和签名身份 | 安装前后版本/架构、manifest 哈希、PE 身份与 Authenticode 验证记录。[安装器身份](phase-vi/windows-release-qualification.md) |
| SIGNED_RELEASE | 发布负责人，证书、公证服务与生产 updater 密钥 | macOS 公证、Windows 验签和 updater 下载/验签/安装/重启；错误签名或截断包被拒绝。[签名前置](phase-vi/signing-preflight.md) |
| MANUAL_KEYBOARD_ACCEPTANCE | 真人、真实键盘/IME/桌面 | 固定候选和设备，记录重叠输入、候选窗、组合键、焦点和 DPI 的实际结果。[输入清单](phase-vi/manual-acceptance.md) |
| MANUAL_7DAY_ACCEPTANCE | 实际使用者，固定候选 | 七天记录、可追溯问题和严重度、升级候选时记录中断与重测项目。[日用清单](52-ddq18-manual-acceptance-checklist.md) |

候选的部分回滚按功能边界执行：日志撤下新来源后旧连接记录仍可读；AI/Inspector 和 Snippet 可单独关闭；系统 Provider 停止新写入后仍需保留旧 ref 的读取或显式迁回通路。恢复备份前先验证来源、设备和数据一致性。发布身份迁移采用 [08](08-data-security-migration.md) 的 A/B/A 单项方案，输入尚缺的新品牌、Identifier、签名主体由负责人提供。
