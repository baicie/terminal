---
status: implementation-review
updated: 2026-12-05
scope: "实现 1 对 Phase VII 设计的落地审查与 ds4.1-f 修复交接"
baseline: "main@f0bdfb04020b60abc29968f900c01c5268c319b1"
candidateHead: "08b4c8e8ced5ae7a68750e96c686d5f0aa71f7fc"
---

# 67 · 实现 1 对应实现审查

## 1. 审查结论

本审查覆盖实现 1 线程中已经落地的生产入口、测试、workflow、GUI 资格汇总和本机证据。审查对象是当前 dirty worktree，源码 fingerprint 为

```text
e3afa319ae1c2284cd5aeca3d4566f48a5d795a5a4bd945556cc09fe964cfd6a
```

上一批次已经把三处 P1 的主要方向接上了。凭据 `Conflict` 已能跨 IPC 传递，构建已切到统一 wrapper，W4 和冷启动报告也补齐了身份字段。候选冻结前仍有四项需要 ds4.1-f 修复。

| 编号 | 严重度 | 结论 | 主要入口 |
| --- | --- | --- | --- |
| F-01 | P1 | 相同 `operationId` 在命令层重试时不能稳定返回 `AlreadyComplete`，已完成迁移可能被重新计算成冲突，且会先预约新的 generation | `src-tauri/src/credential_commands.rs`、`src-tauri/src/credential_migration.rs` |
| F-02 | P1 | 升级 workflow 在同一个 shell step 中把 `$GITHUB_ENV` 当成当前进程环境使用 | `.github/workflows/upgrade-e2e.yml`、`scripts/workflow-env-contract.test.mjs` |
| F-03 | P1 | GUI qualification 不验证所有 case 是否属于同一个候选，混合 run、混合 fingerprint 仍可汇总为 PASS | `scripts/gui-e2e-qualification.mjs` |
| F-04 | P1 | GUI qualification 把含 `PARTIAL` 的结果输出为 `PASS`，`NOT_RUN` 与 `BLOCKED_EXTERNAL` 的退出码也为 0 | `scripts/gui-e2e-qualification.mjs`、`.github/workflows/native-gui-e2e.yml` |

当前准入口径保持为 `NOT_READY_FOR_CANDIDATE`。本机 macOS 升级四场景和冷启动 n=20 可以作为当前源码的诊断证据，正式 qualification 仍为 `STALE`，Windows/Linux GUI、系统凭据、Windows Inspector、签名、公证、updater 和人工验收仍未运行。

## 2. F-01 · 命令层迁移重试不是幂等

### 2.1 触发路径

`credential_migrate_resource` 在读取 journal 之前从 owner 行生成请求。它在 [credential_commands.rs](../../../src-tauri/src/credential_commands.rs) 第 237～247 行读取当前 `credential_ref`，解析 source version，再把 `target_version` 设置为 `source.version + 1`。随后 [credential_commands.rs](../../../src-tauri/src/credential_commands.rs) 第 276～285 行把这些新值送入 `run_migration`。

`run_migration` 会在 [credential_migration.rs](../../../src-tauri/src/credential_migration.rs) 第 407～425 行先调用 `reserve_version`，之后才通过 journal `claim`。journal 的 [same_request](../../../src-tauri/src/credential_migration.rs) 第 835～841 行要求 `expected_old_ref`、target provider 和 target version 全部相同。

第一次命令成功后 owner 已经指向 target reference。再次使用同一个 `operationId` 时，命令读到的是新的 owner reference，因而产生新的 source、`expected_old_ref` 和 target generation。已完成 journal 不能通过 `same_request`，最终走 `Conflict`。新 target generation 的预约发生在冲突判断之前，具体 provider 可能留下无用 reservation。

### 2.2 影响

- 崩溃恢复或重复点击不能按照 IPC 契约返回 `already-complete`。
- 用户可能看到可重试冲突，即使原迁移已经完成。
- 目标 Provider 可能先发生一次额外 generation reservation，再被 journal 冲突拒绝。
- 现有 Rust 测试没有发现问题，因为 `every_stage_is_a_retryable_crash_point` 直接复用同一个 `MigrationRequest`，绕过了命令层重新读取 owner 的行为。

### 2.3 落地设计

命令层必须先按 `operationId` 查询 journal，再决定是否读取 owner。

1. 已有 journal 且 stage 为 `Complete` 时，校验 resource type、resource id、local profile 和 target provider 与调用参数一致，直接返回 `AlreadyComplete`。此分支不得读取新 owner，不得预约 generation，也不得访问 Provider。
2. 已有未完成 journal 时，从 journal 恢复 `expected_old_ref`、target provider、target version 和 resource identity，再调用状态机继续执行。调用者传入的不可变字段必须与 journal 一致。
3. 已有 `Conflict` journal 时返回 `Conflict`，不能用当前 owner 自动改写同一个 operation。用户要基于新 owner 再次迁移时创建新的 operation，并重新读取 source。
4. 只有不存在 journal 时，才从 owner 读取当前 reference 并计算下一代 generation。
5. `reserve_version` 必须在已完成 journal 快速返回之后执行。恢复路径要使用 journal 中的 target generation，并保证同一 operation 的 reservation 可重入。

命令回归至少覆盖以下顺序。

| 顺序 | 操作 | 期望 |
| --- | --- | --- |
| 1 | 新 operation 第一次调用 | `completed`，owner 指向 target |
| 2 | 相同 operation 再次调用 | `already-complete`，Provider 写入、删除和 reservation 计数均不增加 |
| 3 | 新 operation 在 `Verified` 后发生 owner 并发修改 | `conflict`，并发写入保留 |
| 4 | 同一 operation 在 `Writing`、`Verified`、`Cleanup` 崩溃后恢复 | 使用原 target generation 完成或返回 `already-complete` |

## 3. F-02 · `$GITHUB_ENV` 当前 step 作用域错误

### 3.1 触发路径

在 [upgrade-e2e.yml](../../../.github/workflows/upgrade-e2e.yml) 第 131～159 行，shell 先计算 `B_MANIFEST` 和 `B_MANIFEST_SHA`，再把它们写入 `$GITHUB_ENV`。同一个 `run` step 随后在第 140 行启动 Node，并读取 `process.env.B_MANIFEST` 与 `process.env.B_MANIFEST_SHA`。

GitHub Actions 只会把 `$GITHUB_ENV` 的内容注入后续 step。它不会更新当前 shell，也不会更新当前已经启动的 Node 子进程。使用相同结构在本机 shell 复现得到

```json
{"B_MANIFEST":null,"B_MANIFEST_SHA":null}
```

### 3.2 影响

构建本身可能已经完成，但同一个 job 随后读取 `undefined` 路径，无法生成正确的 `current-b-build.json`。现有 `workflow-env-contract.test.mjs` 仍然通过，因为它把写入 `$GITHUB_ENV` 的变量视为所有 step 的静态作用域，未验证当前 step 的进程环境。

### 3.3 落地设计

当前 step 的 Node 调用必须显式接收当前 shell 变量。推荐在写入 `$GITHUB_ENV` 后增加

```sh
export B_MANIFEST B_MANIFEST_SHA
```

再执行 Node。也可以用 `B_MANIFEST="$B_MANIFEST" B_MANIFEST_SHA="$B_MANIFEST_SHA" node ...` 绑定单次子进程。写入 `$GITHUB_ENV` 继续保留，用于后续 step 读取 `B_DMG`、`B_SHA` 和 manifest 路径。

回归测试必须实际执行一段与 workflow 相同的 shell step，断言当前 Node 能读到 manifest 路径、manifest SHA、mode 和 smoke probe，而不是只扫描变量名。

## 4. F-03 · GUI 报告缺少候选身份一致性

### 4.1 已确认行为

在 [gui-e2e-qualification.mjs](../../../scripts/gui-e2e-qualification.mjs) 第 78～93 行，当前 identity check 只要求 `runId`、`invocationId` 和非空 fingerprint，并要求 `source.sha` 是 40 位十六进制值。它没有要求 fingerprint 是 64 位，也没有把各 case 的身份互相比较。

当前实现还没有校验以下字段。

- 所有 case 的 `runId` 是否相同。
- 所有 case 的 source commit 是否相同。
- 所有 case 的 source fingerprint 是否相同且完整。
- 报告的 platform 是否等于命令行传入的 platform。
- binary hash、build manifest hash 和 case 报告是否属于同一个 build。
- W4 matrix 和 W4 visual report 是否属于同一次 invocation。

审查用临时报告为 12 个 case 交替写入两个 `runId`，并交替写入 64 位 fingerprint 与字符串 `short`。当前脚本仍输出 `status: PASS`、`passed: 12`、`notRun: 0`。

### 4.2 影响

不同运行、不同候选或不同平台的报告可以被放入同一个 artifacts 目录，汇总结果仍能进入 PASS。这样得到的 PASS 不能证明候选的完整 GUI 结果。

### 4.3 落地设计

资格汇总先建立一个候选身份 tuple，再逐 case 比较。

```text
runId
sourceCommit    full 40-hex
sourceFingerprint full 64-hex
platform        CLI 参数与报告一致
architecture
binarySha256
buildManifestSha256
```

第一个有效报告建立 tuple，后续报告任何字段不一致都产生 `FAIL`。`invocationId` 可以按 case 不同，但必须能证明它属于同一个 `runId`，并且每个 required case 只能出现一次。缺少任一字段时返回 `NOT_RUN`，重复或混合身份返回 `FAIL`。

`BLOCKED_MARKERS` 当前位于脚本第 35～40 行但没有被使用。平台不可用的判断应来自结构化 verdict 和 blocker 字段，并保留 `BLOCKED_EXTERNAL` 的具体原因，不能依赖 workflow conclusion。

## 5. F-04 · PARTIAL 和 BLOCKED 没有形成失败闭环

### 5.1 已确认行为

脚本 [gui-e2e-qualification.mjs](../../../scripts/gui-e2e-qualification.mjs) 第 150～161 行只在存在 `FAIL`、`NOT_RUN` 或 `BLOCKED_EXTERNAL` 时改变总状态。存在两个 `PARTIAL` 时仍进入最后的 `PASS` 分支。

第 177～179 行的 `qualificationExitCode` 只对 `FAIL` 返回非零。`NOT_RUN`、`BLOCKED_EXTERNAL` 和 `PARTIAL` 都返回 0。当前本机报告实际是 10 个 PASS、2 个 PARTIAL，但命令输出 `status: PASS` 并以 0 退出。

### 5.2 落地设计

状态优先级固定为 `FAIL`、`NOT_RUN`、`BLOCKED_EXTERNAL`、`PARTIAL`、`PASS`。只有 12 个 required case 全部 PASS，且身份一致，汇总状态才是 `PASS`。候选资格 workflow 默认只接受退出码 0 的纯 PASS。诊断报告可以保留各 case 的 PARTIAL 详情，但不能把它写成候选通过。

Windows/Linux job 的 `continue-on-error` 可以继续用于收集环境报告，但必须由单独的候选聚合 job 读取资格 JSON，并在 `status !== PASS` 时失败。这个聚合 job 不能只看 Windows/Linux job 的 conclusion。

## 6. 已通过与尚未闭合的部分

### 6.1 本轮确认通过

- `credential_migrate_resource` 已将 `Completed`、`AlreadyComplete` 和 `Conflict` 结构化返回，前端 rebind 与 model migration 不再把 `Conflict` 计为成功。
- 升级 workflow 已使用 `scripts/build-tauri.mjs --mode smoke-evidence`，生产模式与测试 feature 的负向契约已有测试。
- W4 逐图包含 source commit、完整 fingerprint、run、invocation、viewport、DPR、语义断言和 verdict。当前 macOS W4 为 26 张图，`failures` 和 `notRun` 为空。
- 冷启动样本包含完整 fingerprint。当前 n=20 汇总为 20/20，`RELIABILITY_PASS`。
- macOS 本机升级 normal、downgrade、corrupt-db 和 read-only-data-dir 四份报告通过 `--require-contract`，对应检查数为 21、26、17、21。
- `cargo test credential_migration --lib -- --nocapture` 为 11 passed、0 failed。
- `node --test scripts/gui-e2e-qualification.test.mjs` 为 8 passed、0 failed，`node --test scripts/workflow-env-contract.test.mjs` 为 4 passed、0 failed。两组通过只说明既有测试通过，不能覆盖本报告的负面复现。

### 6.2 当前仍未闭合

- 正式 evidence integrity 为 6/6 PASS，但 qualification 仍有 7 个旧 fingerprint 问题。
- Windows/Linux 原生 GUI、真实系统凭据、Windows 远端 Inspector、Windows 安装升级和 Linux AppImage stock 启动没有真实结果。
- Apple 签名、公证、Windows Authenticode、updater 运行时、8 小时连续 soak、物理键盘/IME 和七天真人试用没有真实结果。
- 当前 worktree 是 dirty，当前本机报告不能代替 clean candidate 的 GitHub provenance。

## 7. ds4.1-f 实现顺序

1. 先修 F-01，并增加命令层同 operation 重试测试。状态机既有 crash-point 测试继续保留。
2. 修 F-02，并把 workflow env contract 改成真实 shell 回归。
3. 修 F-03 和 F-04，再重新生成 macOS qualification 报告。报告应为 `PARTIAL` 时不得写成 `PASS`。
4. 在 clean candidate 上重新构建 smoke、GUI 和 evidence manifest，并重跑 D1、W4、D2。
5. 重新运行 integrity 与 qualification 双门禁，再决定候选是否进入 PR。
6. 按 Phase VII 任务书分别收口 Windows/Linux GUI、系统凭据、Inspector、安装升级、签名、公证、updater 和人工验收。

## 8. 修复结果（2026-12-05）

上述四项已按顺序落地，原始的负面复现保留在上文，下面是修复后的可核查入口。

| 编号 | 修复后 | 回归 |
| --- | --- | --- |
| F-01 | journal 在 owner 之前查询；Complete/Conflict 快速返回；恢复使用 journal 的 source/target generation；`reserve_version` 不在恢复路径重复执行 | `cargo test --lib credential_migration` 13 项（含新增回归）、`credential_commands` 6 项；新增“重试不读 owner”“恢复不写新代际”“重试不重写旧代际” |
| F-02 | workflow 在同一 step 中 `export B_MANIFEST B_MANIFEST_SHA`；`$GITHUB_ENV` 仍供后续 step 使用 | `workflow-env-contract.test.mjs` 6 项，其中真实 `/bin/sh`→Node 回归读取 manifest 与 SHA |
| F-03 | 12 个 case 必须同 `runId`、40-hex commit、64-hex fingerprint、platform/arch、binary hash、manifest hash；`invocationId` 必须属于该 run；W4 matrix 与 case 报告互相校验 | `gui-e2e-qualification.test.mjs` 12 项，含混合 run、短 fingerprint、W4 跨 invocation |
| F-04 | 状态优先级为 FAIL > NOT_RUN > BLOCKED_EXTERNAL > PARTIAL > PASS；只有纯 PASS 退出 0；新增阻塞的候选 qualification gate，读取 Windows/Linux 报告而非 job conclusion | `gui-e2e-qualification-gate.test.mjs` 4 项；`gui-workflow-triggers` 确认 gate 不使用 `needs.*.result` |

修复后，当前 artifacts 中 12 个 case 来自 12 个独立的单 spec 调用，`runId` 各不相同。因此
`node scripts/gui-e2e-qualification.mjs --artifacts e2e/gui/artifacts --platform darwin`
现在**正确返回 FAIL**（1 PASS、11 FAIL），退出码 1。这不是产品回归，而是旧采证方式不再满足
“同一次 suite invocation”的资格契约。需要以 `scripts/run-gui-e2e.mjs` 整轮运行（一次生成
同一个 `runId`）重新采集；在那之前，macOS GUI 的候选资格保持
`NOT_RUN_PENDING_SINGLE_INVOCATION`，不能沿用旧的诊断 PASS。

产品源码、workflow、资格脚本现在比 67 号审查时更新，旧 `e3afa319…` 指纹和 dev.9 构建不能
继续作为本轮证据。重新构建后应把整套 smoke / GUI / 冷启动证据绑定到新的完整 fingerprint。
本轮结束时的完整源码指纹为
`659f1b3d01aa371802e011fd7d83c5a9d06ac813c56740092c6248e484dd247e`；由于本轮尚未
重采 smoke/GUI 产物，该指纹对应的候选证据仍是 `NOT_RUN`，不得把旧二进制当作新证据。
