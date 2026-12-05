---
status: implementation-design
updated: 2026-12-05
scope: "Phase VII 候选集成、跨平台资格、正式证据与外部条件收口"
baseline: "main@f0bdfb04020b60abc29968f900c01c5268c319b1"
handoff: "ds4.1-f"
---

# 64 · Phase VII 详细落地设计

## 1. 目标与边界

Phase VII 的目标是把上一批次已经存在于工作区的产品代码、验收 harness 和本机证据，收敛为一份可以审查、复现和继续实现的候选交付。实现者应优先补齐真实入口和证据绑定，避免重新设计 Terminal Next 已经确定的终端、Session、SFTP、SQLite 恢复和 Provider 底层。

本设计覆盖以下结果。

| 结果 | 完成定义 |
| --- | --- |
| 本地成果保护 | 所有已有改动完成分类、候选分支和逻辑提交，未确认的其他成果不被覆盖 |
| D1 升级资格 | 当前候选的 macOS 升级、降级读取、损坏库和只读目录四场景均有真实报告，且正式 CI 与当前源码绑定 |
| W4 跨平台 GUI | macOS、Windows、Linux 分别记录原生 WebView 结果，截图与语义断言属于同一次运行 |
| 凭据与 Inspector | 真实入口的成功、拒绝、取消、重试、重启和 Host 隔离行为可核查，无法取得的外部环境保持准确状态 |
| D2 性能 | 三个平台使用相同的首终端就绪定义，保留所有样本和失败阶段 |
| D3 收口 | 安装升级、签名、公证、updater、Soak 和人工验收按环境分别判定，不把未运行写成通过 |
| 正式证据 | 六份 evidence、manifest、候选源码和构建产物使用同一个完整 fingerprint |

本轮不改变品牌、默认数据位置、发布通道、生产签名身份或 updater 公钥。没有一次性 VM、签名身份、物理键盘或真人试用时，记录 `NOT_RUN` 或 `BLOCKED_EXTERNAL`，继续完成可在当前仓库和普通 CI 中完成的部分。

## 2. 当前事实与交接口径

本节表格是 2026-12-04 设计交接快照。修复后的本机身份、证据和当前实现边界以 [66 · Phase VII 实施进度](66-phase-vii-implementation-progress.md) 与 [67 · 实现 1 对应实现审查](67-implementation-1-review.md) 为准。

审查时工作区的事实如下。

| 项目 | 当前值 | 解释 |
| --- | --- | --- |
| 本地 HEAD | `08b4c8e8ced5ae7a68750e96c686d5f0aa71f7fc` | 上一批次设计与实现交接所在提交 |
| main / origin/main | `f0bdfb04020b60abc29968f900c01c5268c319b1` | Phase VII 设计基线 |
| 当前工作区 | dirty | 审查时约有 169 个 tracked modified 条目和 233 个 untracked 条目，不能使用 `git add -A` |
| 当前源码 fingerprint | `53955cabb9e05044c34167651271f12f78f68da02a5916d71adeb67c70768bc0` | 由当前源码 qualification 检查计算，不能用短值替代 |
| 正式 evidence fingerprint | `044155f10f9255962c55e967683ccad6afbcced823eac75041fc47b6178de72d` | 旧候选身份，完整性通过，qualification 已过期 |
| macOS 本机升级 | PASS | 四份本机报告均通过 `--require-contract` |
| macOS 本机冷启动 | 20/20 PASS | median 约 1.229 s，p95 约 3.715 s，max 5.791 s |
| W4 macOS | PASS | 当前源码 26 张截图，`failures` 和 `notRun` 为空 |
| Windows/Linux GUI | 未完成 | 现有 workflow 仍是 informational，必须单独读取报告 |

当前仓库的两个门禁必须分开理解。

```text
node scripts/check-verification-evidence.mjs --mode=integrity
```

该门禁检查文件结构、hash 和 manifest 一致性。它通过不代表 evidence 描述当前候选。

```text
node scripts/check-verification-evidence.mjs --mode=qualification
```

该门禁还检查 source fingerprint、run provenance、平台和候选身份。当前结果应保持 `STALE`，直到冻结候选后由合法 CI job 重采。

## 3. 不变量

### 3.1 候选身份不变量

1. 产品源码、构建脚本、真实验收脚本和 evidence 生成器发生任何 fingerprint 范围内的改动后，旧 qualification 立即失效。
2. 所有正式证据必须来自 clean candidate checkout。工作区本机报告可以用于诊断和预验收，不能冒充 GitHub Actions provenance。
3. 一个报告只描述一个 candidate、一个平台、一个 build mode 和一次 invocation。不得把不同候选的 artifact 拼成整体 PASS。
4. `PASS`、`PARTIAL`、`NOT_RUN`、`FAIL`、`BLOCKED_EXTERNAL` 是独立状态。分母必须在报告中写明。

### 3.2 凭据不变量

1. SQLite、localStorage、普通日志、Inspector、AI context、截图和 evidence 不得出现 secret value。
2. 前端 IPC 只发送资源类型、资源 ID、Provider ID 和 operation ID。secret 由 Rust Provider 读取和写入。
3. 迁移遵循 `Prepared → Writing → Verified → Committed → Cleanup → Complete`。`Committed` 之后 owner reference 已经切换，旧 Provider 清理失败只能进入可重试的 cleanup 状态。
4. `Conflict` 是业务结果，不是成功结果。界面必须告诉用户该资源未完成迁移，并保留下一次重试所需的 journal。
5. 设备绑定的 system reference 必须在读取、迁移和 session resolve 三条路径上使用同一份 profile 校验。

### 3.3 Session 与 Inspector 不变量

1. Inspector 使用独立 exec channel，不污染交互 Shell，也不参与 terminal output ACK。
2. renderer 只能选择固定 `InspectorProbeKind`，不能传入任意 command、path 或 shell fragment。
3. 每次 probe 使用 `requestId + hostId + sessionId + generation`。迟到结果必须丢弃，Host A 的结果不能显示在 Host B 上。
4. 取消是 best effort，但必须有有限 deadline。取消 probe 不得取消同一 Session 上的交互 Shell。
5. 关闭面板、切换 Host、断连和重连都必须释放或失效对应请求。

### 3.4 GUI 与性能不变量

1. W4 必须运行在真实 Tauri WebView。Chromium 或普通浏览器截图只能作为 harness 调试，不能成为平台 PASS。
2. 截图 PASS 必须同时具备行为断言、viewport、DPR、平台、候选身份和 invocation 身份。
3. 冷启动终点是首个真实 terminal 创建、PTY 启动并完成 marker 交互，而不是窗口出现。
4. 前一轮应用进程退出后再开始下一轮。profile 隔离、缓存条件、版本、架构和 WebView 版本必须进入报告。

## 4. 生产入口与证据入口

| 能力 | 生产入口 | 测试与证据入口 |
| --- | --- | --- |
| 构建模式 | `scripts/build-tauri.mjs` 与 `scripts/build-contract.mjs` | `build-contract.test.mjs`、`build-tauri.mjs --print` |
| 升级与恢复 | `src-tauri/src/db_recovery.rs`、`user_backup.rs`、`user_restore.rs` | `scripts/verify-install/upgrade-e2e.mjs`、`check-upgrade-evidence.mjs` |
| GUI | `packages/frontend/src/layout`、路由和各 View | `scripts/run-gui-e2e.mjs`、`e2e/gui/specs`、`gui-e2e-report.mjs` |
| 凭据 Provider | `credential_commands.rs`、`credential_migration.rs`、平台 Provider | `credential_*` Rust tests、前端 service tests、平台真实环境 |
| Inspector | `src-tauri/src/inspector.rs`、`session_exec` | `features/inspector` tests、真实 sshd fixture、Windows OpenSSH |
| 日志导出 | `src-tauri/src/log_export.rs` | Rust atomic export tests、真实系统对话框验收 |
| 冷启动 | 前端 bootstrap、PTY/session ready marker | `run-local-cold-start-stopwatch.mjs` 和对应平台 runner |
| 正式 evidence | `scripts/build-verification-evidence.mjs`、`real-machine-matrix.yml` | integrity 与 qualification 双门禁 |

实现者修改生产入口后，先运行对应的本地测试，再更新设计进度。不要直接改历史 evidence 的 fingerprint、run ID 或 verdict。

## 5. 先行修复的上批次问题

上批次审查结论见 [65 · 上批次实现审查](65-previous-batch-implementation-review.md)。以下三项在候选冻结前必须完成。

本节保留实施前的缺口描述，作为实现契约和回归依据。实现 1 已完成 conflict 结果传播、统一 build wrapper、W4 逐图身份和冷启动身份的第一阶段落地，剩余的命令层幂等、workflow 当前 step 环境、候选身份一致性以及 PARTIAL/BLOCKED 失败闭环见 [67](67-implementation-1-review.md)。

### 5.1 迁移冲突必须跨 IPC 保留为业务失败

当前 Rust 命令把 `Completed`、`AlreadyComplete` 和 `Conflict` 都映射为同一个成功的 `Result`，前端的 rebind 和 model migration 又把任何 resolved invoke 计数为成功。并发修改 owner reference 时，用户会看到成功提示，但资源实际没有迁移完成。

落地契约如下。

```ts
type CredentialMigrationOutcome =
  | 'completed'
  | 'already-complete'
  | 'conflict'

interface CredentialProviderMigrationResult {
  operationId: string
  outcome: CredentialMigrationOutcome
  stage: string
  targetProvider: string
  targetVersion: number
  retryable: boolean
}
```

Rust 仍可将结构化的输入错误和 Provider 错误作为 `Err` 返回。owner 条件更新为 0 时返回 `outcome: conflict`，并保留 journal。前端只有 `completed` 和 `already-complete` 增加成功计数。`conflict` 进入失败计数，刷新 owner 状态，显示可重试原因，并不调用 `onMigrated`。

最小回归集包含三项。

| 场景 | 期望 |
| --- | --- |
| 正常一次迁移 | `completed`，owner 指向 target，旧值清理完成 |
| 相同 operation 重试 | `already-complete`，不重复写入或删除 |
| owner 在 Verified 后被其他写者改变 | `conflict`，owner 新值保留，旧值和 target 的处理符合 journal 状态，界面不提示成功 |

### 5.2 所有测试构建必须经过统一构建契约

`build-contract.mjs` 已定义 `production`、`smoke-evidence` 和 `gui-e2e` 三种模式。升级 workflow 当前仍手写 `VITE_TERMINAL_SMOKE_BUILD=1`、Rust feature 和 version config。该路径未来修改时容易再次出现 frontend flag、Rust feature 和 manifest 不一致。

升级 job 应通过 `scripts/build-tauri.mjs` 生成 argv、环境和 build manifest。迁移延迟、Team migration delay、Vault probe 等测试注入参数作为明确的测试参数传入统一 wrapper。若 wrapper 当前不支持额外 feature，应先扩展 wrapper 的显式参数和测试，再迁移 workflow。生产模式必须继续拒绝 smoke 和 GUI feature。

验收要求如下。

1. workflow 中不再拼接 `pnpm tauri build` 的 feature 字符串。
2. `--print` 输出的 argv、Vite 环境、mode、profile、bundle 和 manifest 与实际构建一致。
3. production、smoke-evidence、gui-e2e 各有正向和负向测试。
4. upgrade report 写入 `buildMode` 和 artifact manifest hash，不能只写 `instrumentedBuild: true`。

### 5.3 W4 截图必须携带完整 invocation 身份

当前 `w4.json` 已包含 source fingerprint、binary hash、平台、架构、DPR、尺寸和截图路径，但截图条目没有完整的 `sourceCommit`、`runId`、`invocationId` 和 `capturedAt`。任务书要求的截图级追溯因此不完整。

每一张截图和对应语义记录必须具备以下字段。

```json
{
  "platform": "darwin|windows|linux",
  "caseId": "w4-...",
  "sourceCommit": "full commit sha",
  "sourceFingerprint": "full fingerprint",
  "runId": "workflow or local run id",
  "invocationId": "one spec invocation",
  "capturedAt": "RFC3339",
  "viewport": { "width": 1440, "height": 900 },
  "devicePixelRatio": 2,
  "semanticAssertions": ["..."],
  "verdict": "PASS|FAIL|NOT_RUN"
}
```

截图元数据由 harness 注入，spec 不从本机 Git 状态推断 candidate。缺失 metadata 只能是 `NOT_RUN`，不能填空字符串后计入 PASS。

## 6. 任务拆分与依赖

### Batch A · 保护和修复

| ID | 任务 | 主要文件 | 依赖 | 完成条件 |
| --- | --- | --- | --- | --- |
| A0 | 工作区分类与候选分支 | Git、63、verification | 无 | 记录 base、候选 ref、文件分类，未确认文件不丢失 |
| A1 | 迁移 outcome 修复 | `credential_commands.rs`、migration service、两个前端调用方 | A0 | 三个迁移结果和并发冲突回归通过 |
| A2 | 构建 workflow 收口 | `build-contract.mjs`、`build-tauri.mjs`、`upgrade-e2e.yml` | A0 | workflow 只调用统一入口，build manifest 可核查 |
| A3 | evidence schema 补齐 | GUI harness、W4 spec、报告器 | A0 | 每张截图具备完整身份字段，缺字段不计 PASS |

Batch A 不要求把当前所有产品文件机械拆成多个 commit。一个 commit 必须包含其完整构建闭包，提交前保留 `git diff --check` 和文件分类报告。

### Batch B · D1、W4、凭据和 Inspector

| ID | 任务 | 主要入口 | 完成条件 |
| --- | --- | --- | --- |
| B1 | macOS 当前候选升级 CI | `upgrade-e2e.yml`、`upgrade-e2e.mjs` | A→B、B→A、corrupt、read-only 四项真实 PASS，报告绑定 candidate |
| B2 | Windows W4 Native GUI | `native-gui-e2e.yml`、`run-gui-e2e.mjs` | WebView2 真实运行，逐 case 语义断言和截图，失败分类可核查 |
| B3 | Linux W4 Native GUI | 同上 | WebKitGTK 真实运行，桌面依赖缺失时精确写 `BLOCKED_EXTERNAL` |
| B4 | Inspector Windows 真实验收 | `inspector.rs`、frontend inspector、Windows OpenSSH fixture | detect、metrics、timeout、Host 切换、取消、重连、资源释放独立记录 |
| B5 | 系统凭据平台验收 | 三个平台 Provider、credential session | 创建、读取、拒绝、锁定、重启、升级读回和清理分别记录 |

B2、B3 的平台 GUI 结果不能从 workflow 的 conclusion 推断。必须读取 `gui-e2e.json` 中的 case verdict、`notRun` 和 failure classification。

### Batch C · D2 和正式证据

| ID | 任务 | 完成条件 |
| --- | --- | --- |
| C1 | 三平台冷启动 n=20 | 统一 marker 终点，输出全部样本、失败阶段、统计和环境 |
| C2 | 候选冻结 | clean checkout、完整 fingerprint、lockfile、build contract、manifest hash |
| C3 | 六份 evidence 重采 | 六份 provenance 均指向同一 sourceCommit、fingerprint、runId 和 artifact |
| C4 | 双门禁 | integrity PASS，qualification PASS，matrix contract PASS |

### Batch D · D3 和交付

| ID | 任务 | 完成条件 |
| --- | --- | --- |
| D1 | Windows 安装升级 | 只在一次性 profile/VM 可用时执行 A→B，包含数据、GUI、SSH、SFTP、Inspector 和清理 |
| D2 | Linux 安装验收 | DEB、AppImage 分别记录安装、启动、迁移和桌面依赖结果 |
| D3 | Soak | 既有 deadline-driven workload 连续运行 28,800,000 ms，不能拼接短进程 |
| D4 | 签名、updater、人工 | 只有真实签名身份、公证、updater 和真人试用才可产生对应 PASS |
| D5 | PR 和合并 | required checks、真实 case verdict、候选 SHA 和最终报告互相一致 |

## 7. D1 升级与恢复详细设计

### 7.1 构建

候选 B 的构建过程必须生成以下可核查对象。

```json
{
  "sourceCommit": "full sha",
  "sourceFingerprint": "full fingerprint",
  "buildMode": "smoke-evidence",
  "profile": "release",
  "features": ["custom-protocol", "smoke-probe", "smoke-vault-probe"],
  "frontendEnvironment": {},
  "artifactSha256": "full sha",
  "manifestSha256": "full sha"
}
```

instrumented B 只用于测试。它不能上传到正式 release asset，也不能被称为签名候选。

### 7.2 四场景

| 场景 | 注入 | 必须观察 |
| --- | --- | --- |
| 正常 A→B | 真实 dev.1 数据 | hosts 新列、settings、workspace/layout、Team Sync 本地表、Vault 文件逐字段保留，备份可读 |
| B→A | additive schema | A 可读支持字段，B-era 字段和数据 hash 保留，若未来 schema 不兼容则明确拒绝 |
| corrupt DB | 文件损坏 | 原文件集字节保留，错误分类准确，无静默覆盖，恢复路径可重试 |
| read-only directory | 真实目录权限 | 写入真实失败，原数据保留，错误可见，权限恢复后重试成功 |

每个场景都要记录 `PROCESS_EXITED`、`STREAMS_CLOSED`、`OWNED_CHILDREN_SETTLED` 和 `DB_HANDLES_RELEASED`。启动超时必须分解到 process launch、runtime、database、frontend、terminal、PTY 和 renderer 阶段。

### 7.3 macOS activation

只激活本轮 harness 启动并拥有的 PID。激活失败写日志并让报告进入 `NOT_RUN` 或 `FAIL`，不能关闭系统安全策略，不能修改全局 WebKit throttle。应用完成 migration readiness 后再继续 schema 断言。

## 8. W4 三平台 GUI 设计

每个平台都使用同一条链路。

```text
Frozen Candidate
  → build manifest
  → isolated profile
  → real Tauri process
  → native WebView
  → WebDriver
  → semantic assertions
  → screenshot metadata
  → per-platform report
```

### 8.1 用例集合

复用现有 W4 01～10，不新增第二套 GUI 框架。每个 case 应至少覆盖以下状态。

| 区域 | 状态 |
| --- | --- |
| Terminal workspace | focus-only、workspace、split、窄窗、重连 |
| Hosts | 列表、详情、无结果、表单必填错误、同名 host 按 ID |
| SFTP | empty、dock、full、mobile、真实 path replacement |
| Logs | empty、列表详情、窄窗、导出入口 |
| Settings | deep link、搜索、有结果、无结果、IME 组字 |
| Palette | 分组、快捷键 chip、Open/Switch scope、无结果 |

真实系统对话框、Windows 物理键盘和 100/125/150% 缩放必须单列为 case。自动化未执行时写 `NOT_RUN`，不能使用相邻 viewport 推断。

### 8.2 失败分类

```text
PRODUCT_DEFECT
HARNESS_FAILURE
ENVIRONMENT_UNAVAILABLE
EXPECTED_PLATFORM_DIFFERENCE
```

分类必须有日志、退出状态或断言依据。`continue-on-error` 只影响 workflow 汇总，不能改变 case verdict。

## 9. 凭据和 Inspector 的真实验收设计

### 9.1 Provider

每个平台使用一次性 profile、一次性 credential 和隔离 fixture。执行顺序固定为创建、系统存储确认、产品读取、应用重启、真实 SSH 认证、删除、系统存储清理。日志只写 Provider、resource ID、generation、stage 和错误分类。

系统存储不可用时显示真实状态，例如 `locked`、`denied` 或 `unavailable`。mock provider 只能证明迁移状态机，不能证明系统资格。

### 9.2 Migration

迁移 journal 是单资源单 operation。新请求先检查相同 operation 是否已完成，再校验 owner 的 expected old ref。写入 target 后逐 kind read-back，验证成功后条件更新 owner 和 journal。条件更新为 0 返回 conflict。旧 generation 只在 commit 成功后进入 cleanup。cleanup 可以因崩溃重试，不能删除新 generation。

### 9.3 Inspector

Windows 远端场景至少包含以下顺序。

```text
Host A connect → Inspector refresh → metrics read
→ Host B switch → Host A late result must drop
→ timeout/cancel → reconnect → refresh again → close and release
```

结果中保留 `requestId`、`hostId`、`sessionId`、`generation`、`operation`、`lifecycleState`、固定 command、采样时间、单位和缺失指标。平台未知、权限拒绝、缺少 PowerShell 或命令空输出必须各自分类。

## 10. D2 性能设计

每个平台至少 n=20，保留全部样本。

```json
{
  "iteration": 1,
  "launchAtMonotonicMs": 0,
  "terminalReadyAtMonotonicMs": 1234,
  "latencyMs": 1234,
  "verdict": "PASS",
  "failureStage": null,
  "processIdentity": "...",
  "profileIdentity": "...",
  "webViewVersion": "..."
}
```

统计必须输出 sampleCount、passedCount、failedCount、timeoutCount、min、median、p95、max 和 percentile 算法。任何超过 10 秒的样本保留现场，并拆分启动、runtime、DB、frontend、terminal、PTY 和 renderer 阶段。不能删除失败样本或调整终点获得 PASS。

## 11. 正式证据与报告结构

最终报告建议采用以下结构。

```text
candidate
  sourceCommit
  sourceFingerprint
  dependencyLock
  worktreeState
  buildManifests
qualification
  d1Upgrade
  w4GuiByPlatform
  inspectorByPlatform
  credentialsByPlatform
  d2ColdStartByPlatform
  evidenceFiles
  gates
d3External
  installUpgrade
  soak
  signing
  notarization
  updater
  manualKeyboard
  manualSevenDay
blockers
admission
```

`admission` 至少区分 `CORE_CANDIDATE`、`CURRENT_QUALIFIED`、`INTERNAL_TRIAL_READY` 和 `RELEASE_READY`。有 P0、未处理 P1、数据丢失、认证串 Host 或明文泄漏时，对应准入必须为 FAIL。

## 12. 最终验证命令

实现完成后按依赖顺序运行以下检查，命令结果写入进度文档或最终报告。

```text
git diff --check
pnpm typecheck
pnpm lint
pnpm check:source-size
pnpm test
cargo test --manifest-path src-tauri/Cargo.toml
node scripts/build-contract.test.mjs
node scripts/verify-install/check-upgrade-evidence.test.mjs
node scripts/render-readiness-matrix.mjs --check
node scripts/check-verification-evidence.mjs --mode=integrity
node scripts/check-verification-evidence.mjs --mode=qualification
```

涉及 GUI、升级、平台凭据或正式 evidence 的命令，必须追加对应报告路径和完整 run identity。任何命令因为外部环境未运行，都保留原始退出信息并标记状态。

## 13. 交付停止条件

满足以下条件后停止扩展架构范围。

1. 工作区成果已保护，候选提交可从 clean checkout 重建。
2. 上批次的迁移 conflict、统一构建入口和 evidence metadata 问题已修复并有回归测试。
3. 当前环境可执行的 macOS、Windows、Linux 项目已全部运行，未具备环境的部分写明阻塞。
4. 正式 evidence 与最终候选完全绑定，qualification 不再引用旧 fingerprint。
5. D3 只剩签名身份、外部 VM、真人操作等明确外部条件。
6. 最终报告中的分母、状态、候选身份和准入等级可以由第三方沿入口复核。
