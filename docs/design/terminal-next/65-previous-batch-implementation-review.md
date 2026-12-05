---
status: review-report
updated: 2026-12-04
scope: "上一批次 Terminal Next 实现与验收资产的静态复审"
reviewBase: "main@f0bdfb04020b60abc29968f900c01c5268c319b1"
reviewHead: "08b4c8e8ced5ae7a68750e96c686d5f0aa71f7fc plus dirty worktree"
---

# 65 · 上批次实现审查

## 1. 审查范围与结论口径

本次审查读取了 Phase VII 任务书、Terminal Next 设计入口、62 实施任务、63 实施进度、升级 harness、GUI harness、凭据 Provider、Inspector、日志导出和现有 evidence 门禁。工作区包含上一批次大量未提交和未跟踪文件，因此本报告审查了工作区真实入口，不能只依据 `git diff`。

审查使用 Tauri 维度检查了 command 输入校验、异步 I/O、IPC 类型、错误传播、权限边界、共享状态、跨平台条件编译、构建模式和证据 provenance。当前没有把未运行的 Windows/Linux、系统凭据、签名和人工结果提升为 PASS。

检查结果如下。

| 检查 | 结果 |
| --- | --- |
| `node scripts/check-verification-evidence.mjs --mode=integrity` | PASS，6 份文件结构和 hash 一致 |
| `node scripts/check-verification-evidence.mjs --mode=qualification` | FAIL，7 个问题，旧 fingerprint `044155f1…` 与当前 `53955cab…` 不同 |
| `node scripts/render-readiness-matrix.mjs --check` | PASS，生成表与数据一致 |
| macOS 本机四份升级报告 | PASS，契约检查通过 |
| macOS 本机冷启动 | PASS，20/20 |
| macOS W4 | PASS，26 张截图，`failures=[]`、`notRun=[]` |
| Windows/Linux GUI | 未完成，workflow 为 informational |
| 真实三平台系统凭据 | 未运行 |

## 2. Findings

### P1-01 · 迁移 conflict 被 IPC 和界面当作成功

位置位于 [`src-tauri/src/credential_commands.rs`](../../../src-tauri/src/credential_commands.rs) 的 `credential_migrate_resource`，约第 275～286 行，以及 [`packages/frontend/src/components/credential-storage/credential-rebind-action.tsx`](../../../packages/frontend/src/components/credential-storage/credential-rebind-action.tsx) 约第 77～89 行和 [`packages/frontend/src/view/settings/credential-model-migration.tsx`](../../../packages/frontend/src/view/settings/credential-model-migration.tsx) 约第 66～95 行。

Rust 将 `MigrationOutcome::Conflict(journal)` 与 `Completed`、`AlreadyComplete` 合并，只返回 `stage` 字符串。两个前端调用方只要 `invoke` 没有抛异常，就增加成功计数或显示成功 toast。

触发条件是 target 已写入并验证后，owner reference 被另一个写者改动，条件更新返回 0。迁移状态机本身正确地保留了 conflict，但 IPC 契约丢失了这个业务结果。

影响是用户会认为凭据已经切换，下一次连接可能继续使用另一个 generation 或旧 Provider。批量迁移还会把 conflict 计入 migrated，使成功数量失真。

最小修复是把 `outcome` 和 `retryable` 作为结构化字段跨 IPC 返回。只有 `completed` 和 `already-complete` 计为成功。`conflict` 应刷新 owner 状态、保留 journal 并显示可重试错误。必须增加正常、幂等和并发冲突的 Rust 与前端测试。

### P1-02 · 升级 workflow 绕过统一 build contract

位置位于 [`.github/workflows/upgrade-e2e.yml`](../../../.github/workflows/upgrade-e2e.yml) 的当前 B 构建步骤，约第 117～124 行。该步骤直接拼接 `VITE_TERMINAL_SMOKE_BUILD=1`、`--features smoke-probe,smoke-vault-probe` 和 `pnpm tauri build`。仓库已有 [`scripts/build-contract.mjs`](../../../scripts/build-contract.mjs) 和 [`scripts/build-tauri.mjs`](../../../scripts/build-tauri.mjs)，但该 workflow 没有通过统一入口生成 argv 与环境。

触发条件是 build contract 的 mode、feature 或禁止环境变量发生调整，而 upgrade workflow 保留旧的手写字符串。此时 smoke frontend、Rust probe、manifest 和实际 artifact 可能不属于同一模式，静态 contract tests 也无法证明该 workflow 的真实调用。

影响是升级报告可能使用与构建模式不一致的 instrumented binary。生产模式误带测试能力或 smoke 模式漏掉 probe 都会表现为验收超时，且问题出现在候选 CI 而不是代码测试中。

最小修复是让 workflow 调用 `scripts/build-tauri.mjs`，为 migration delay、Vault probe 和额外测试 feature 增加明确参数，并把最终 `buildMode`、feature 集和 manifest hash 写入 upgrade report。必须保留 production 模式不含测试 feature 的负测试。

### P1-03 · Windows/Linux GUI workflow 是 informational，不能形成资格门禁

位置位于 [`.github/workflows/native-gui-e2e.yml`](../../../.github/workflows/native-gui-e2e.yml) 的 Windows job 约第 175～180 行和 Linux job 约第 224～228 行，两者使用 `continue-on-error: true`。

这不会把产品失败伪装成 case PASS，且当前进度文档已经把 Windows/Linux 标为未运行或待外部验证。问题在于 workflow conclusion 不能作为 D2 或 W4 的准入信号，任何上层汇总若只读取 job 绿色状态，就可能错误地把平台 GUI 当成通过。

最小修复是让 `gui-e2e-report.mjs` 成为唯一事实来源，按平台读取每个 case、`notRun` 和 failure classification。候选资格 workflow 必须显式要求 Windows/Linux 的报告满足各自 case contract。确实因为 WebView、桌面或 runner 缺失时，结果为 `BLOCKED_EXTERNAL`，不能依赖 job conclusion 推断。

### P2-01 · W4 截图条目缺少完整运行身份

位置位于 [`e2e/gui/specs/w4-visual.e2e.mjs`](../../../e2e/gui/specs/w4-visual.e2e.mjs) 约第 705～751 行和生成的 `e2e/gui/artifacts/w4/w4.json`。矩阵根部已有 fingerprint、binary hash、平台和 DPR，但截图条目只有 case、viewport、路径、尺寸和局部状态，没有完整 `sourceCommit`、`runId`、`invocationId`、逐图 `capturedAt` 和语义断言列表。

影响是截图可以证明某次视觉结果，却不能独立证明它属于哪次候选 invocation。多次本地运行或 workflow artifact 汇总时，截图和报告的关联依赖目录约定。

最小修复是由 `run-gui-e2e.mjs` 注入完整 run identity，由 spec 给每张截图写完整 metadata。字段缺失时报告为 `NOT_RUN`。不要通过补写历史 JSON 的方式修复旧证据。

### P2-02 · 当前本机冷启动报告的 fingerprint 不是完整值

位置位于 `docs/verification/2026-12-04-macos-cold-start-current-n20/result.json` 的 `provenance.sourceFingerprint`，当前文件保存的是短值 `53955cab`。当前源码实际 fingerprint 是完整的 `53955cabb9e05044c34167651271f12f78f68da02a5916d71adeb67c70768bc0`。

该报告明确标记为 local，不能用于 GitHub qualification，但短 fingerprint 仍不足以作为可核查的候选绑定。报告还标记 dirty worktree，说明它可以作为本机诊断证据，不能替代 clean candidate evidence。

最小修复是修改报告生成器，使 local report 也写入完整 fingerprint，并在 report 中保留 `sourceHead`、`dirtyWorktree`、build mode 和 artifact hash。重新运行当前候选后生成新文件，不手工编辑旧报告。

## 3. 已审查且当前没有新增缺陷的区域

### 3.1 Inspector

`src-tauri/src/inspector.rs` 使用固定 `InspectorProbeKind` 和 Rust 常量选择 command，request ID 有长度和字符集校验，并通过 `session_exec` 运行独立 exec。前端对 detect、Windows fallback、平台 probe、取消、Host 切换和 generation 有测试。该设计符合固定意图和交互 shell 隔离要求。

仍需真实 Windows OpenSSH、权限拒绝、未知 OS、缺少工具和 Host A/B 迟到结果证据。静态审查不能替代这些结果。

### 3.2 凭据迁移状态机

`credential_migration.rs` 已包含 journal、条件 owner update、target read-back、cleanup 重试、重复 operation 和 open journal 唯一约束。journal 只保存资源标识、Provider、generation、stage 和计划 parts，不保存 secret。状态机的主要缺口在 outcome 传播，而不是重新设计状态机。

### 3.3 日志导出

`log_export.rs` 将系统保存对话框和同目录临时文件保留在 Rust 侧，flush、sync 和 rename 组成提交路径，取消或失败清理临时文件。前端导出预览先固定快照并再次脱敏。真实系统对话框仍未运行，不能将 Rust 单元测试写成 GUI PASS。

### 3.4 构建隔离

`build-contract.mjs` 已区分 production、smoke-evidence 和 gui-e2e，并有禁止环境变量和 release eligibility 检查。问题是升级 workflow 尚未完全复用它，不是缺少构建模式模型。

### 3.5 macOS activation 与升级恢复

macOS activation 针对 harness 拥有的 PID，失败有明确返回路径，没有修改全局 WebKit 策略。升级 harness 已有 quiescence、故障场景和报告契约。本机四场景报告经 `check-upgrade-evidence --require-contract` 通过，正式候选仍需在 clean CI 中重采。

## 4. 实现顺序与回归矩阵

实现者按以下顺序修复，避免在旧证据上继续堆代码。

| 顺序 | 修改 | 必须先通过 |
| --- | --- | --- |
| 1 | credential outcome 和冲突测试 | Rust credential tests、前端迁移 tests |
| 2 | upgrade workflow 改用 build wrapper | build contract tests、upgrade evidence contract |
| 3 | GUI evidence metadata | GUI harness tests、W4 report schema |
| 4 | clean candidate 上重跑 D1、W4、D2 | 当前源码 fingerprint 与 manifest |
| 5 | 真实平台 Provider、Inspector 和安装升级 | 对应一次性环境与 cleanup 证据 |
| 6 | qualification、PR 和最终报告 | integrity、qualification、readiness matrix |

每个回归报告至少包含以下事实。

```text
candidate commit
source fingerprint
build mode
platform and architecture
run id and invocation id
case verdicts
notRun and blockers
artifact and report hashes
```

## 5. 审查结论

上一批次已经完成大量生产实现和 macOS 自动化验证，当前最重要的工作是收敛契约，而不是扩大产品范围。P1-01 必须先修复，因为它涉及用户对凭据迁移结果的错误判断。P1-02 必须在候选冻结前收口，因为它直接影响升级二进制和证据身份。P1-03 与 P2-01、P2-02 必须在 W4 和正式 evidence 报告中处理，否则跨平台结果和截图无法作为完整资格记录。

在这些项目完成前，当前状态应保持如下口径。

```text
实现代码：大部分目标切片已落地
macOS 本机验收：当前源码范围内通过
正式 qualification：STALE
Windows/Linux GUI：分别待真实报告
三平台系统凭据与 Windows Inspector：未运行
D3 签名、公证、updater 和人工试用：外部阻塞
```
