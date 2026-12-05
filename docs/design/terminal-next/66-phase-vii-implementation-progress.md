---
status: implementation-progress
updated: 2026-12-05
scope: "Phase VII P1/P2 修复、同指纹本机验收、正式资格边界"
baseline: "main@f0bdfb04020b60abc29968f900c01c5268c319b1"
---

# 66 · Phase VII 实施进度

本文件记录 [64 · Phase VII 详细落地设计](64-phase-vii-detailed-design.md) 与
[65 · 上批次实现审查](65-previous-batch-implementation-review.md) 指定的五项优先修复，
以及修复后在同一源码身份上重新取得的本机证据。所有结果仍是 **本地候选验收**；
`docs/verification/evidence-manifest.json` 与六份正式 evidence 没有改写。

## 1. 当前结论

| 项目 | 状态 | 证据 |
| --- | --- | --- |
| P1-01 迁移 conflict 与幂等重试 | ✅ 已修复 | journal 先于 owner 查询；Complete/Conflict 无副作用返回；恢复使用 journal generation；新增 owner-read=0、无新 reservation、无旧代际重写回归 |
| P1-02 统一 build contract | ✅ 已修复 | `build-contract.test.mjs` 14 项；workflow 只走 wrapper；同一 step 显式 `export B_MANIFEST B_MANIFEST_SHA`，并有真实 shell→Node 回归 |
| P1-03 Windows/Linux GUI 资格 | ✅ 已修复 | 12 case 必须同 run/commit/fingerprint/platform/binary/manifest；W4 图像与 case 报告交叉校验；阻塞聚合 job 读取 Windows/Linux 报告 |
| P2-01 W4 截图身份 | ✅ 已修复 | 逐图字段与 case 报告交叉校验；旧 26 图属于旧 fingerprint，不能沿用 |
| P2-02 冷启动完整 fingerprint | ✅ 已修复 | 新采样器 + 强制 64-hex 汇总 + 20 份原始样本；旧样本需在新 fingerprint 上重采 |
| 本机 D1 升级四场景（旧 fingerprint） | ✅ PASS（旧候选） | normal 21 / downgrade 26 / corrupt-db 17 / read-only 21 checks；源码已变，需重采 |
| macOS GUI 12-case 资格 | 🟡 本机诊断 `FAIL` | 旧 artifacts 的 12 个 case 来自 12 个独立单 spec invocation，新规则如实判为 `FAIL`（runId 不一致）。需用整轮 suite 重采后才能重新判定；不得把旧 `e3afa319…` PASS 沿用 |
| 本机第一终端冷启动（旧 fingerprint） | ✅ PASS（旧候选） | 20/20，median 1.458 s、p95 2.660 s、max 3.068 s；源码已变，需重采 |
| 当前 GUI 二进制单实例（旧 fingerprint） | ✅ PASS（旧候选，4 场景） | GUI binary `9be5fc03…`；单 DB、二次激活、SIGKILL 后读回/写入、跨 HOME 激活；日志/焦点 NOT_RUN |
| 正式 qualification | 🟡 STALE | integrity 6/6 PASS；qualification 7 个旧 fingerprint 问题 |
| Windows/Linux GUI、系统凭据、Inspector | NOT_RUN | 缺对应真实平台环境 |
| 签名、公证、updater、8h soak、七天试用 | BLOCKED_EXTERNAL | 缺签名身份、长时 runner 与真人环境 |

旧候选身份（用于说明已落盘证据，不是当前源码）：

```text
source commit:      08b4c8e8ced5ae7a68750e96c686d5f0aa71f7fc (dirty worktree)
source fingerprint: e3afa319ae1c2284cd5aeca3d4566f48a5d795a5a4bd945556cc09fe964cfd6a
smoke binary:       638c14392c08e7054e44601fe7c72301177a162d9551665f82da13c6ed29300a
smoke manifest:     49b10e5b4fe38f56143237de2f5ae7b54ab3bfb01263362cded2cbb67ce56cca
GUI binary:         9be5fc03373ad6b9850ff94c27b241a9b37913142152ff95b453d59af8034ee2
```

当前源码在本轮 F-01～F-04 修复后 fingerprint 为
`659f1b3d01aa371802e011fd7d83c5a9d06ac813c56740092c6248e484dd247e`。该指纹的 smoke/GUI/
冷启动证据尚未重采，所以上表的二进制和本机 PASS 只能描述旧候选。

该工作树是 dirty candidate；它不是 clean checkout，也不能替代 GitHub Actions
provenance。

## 2. P1-01 · 迁移 conflict 不再被当作成功

**问题。** Rust 把 `Completed`、`AlreadyComplete` 与 `Conflict` 合并成一个成功
`Result`；前端只要 invoke 不抛异常就显示成功或增加迁移计数。owner 在 Verified
之后被其他写者改变时，凭据实际没有迁移，用户却看到成功。

**实现。**

- `credential_migrate_resource` 返回结构化 `outcome` 与 `retryable`；
  `completed`、`already-complete`、`conflict` 是三个独立业务结果。
- `credential-rebind-action.tsx` 在 conflict 时刷新 Provider 状态、显示可重试错误，
  不调用 `onMigrated`。
- `credential-model-migration.tsx` 只把前两种结果计入 migrated；conflict 计入
  failed，并与成功提示分开。
- journal 不因 conflict 被删除，下一次重试可以继续；三语 locale 已补冲突文案。

**回归。** journal 优先、AlreadyComplete 不读 owner、恢复使用 journal generation、
重试不重写旧代际共 4 项状态机回归；命令层分类/映射 3 项；前端 provider migration
与两个调用方冲突测试 6 项。运行 `cargo test --lib credential_migration` 为 13 项、
`cargo test --lib credential_commands` 为 6 项。

## 3. P1-02 · 所有测试构建经过统一契约

**问题。** 升级 workflow 手写 `VITE_TERMINAL_SMOKE_BUILD=1`、Rust feature 和
`pnpm tauri build`，与 `build-contract.mjs` 的 mode 定义并行维护；production
模式的“不得带测试能力”约束也无法证明覆盖到该 workflow。

**实现。**

- `scripts/build-contract.mjs` 支持 bundles、config、extra Rust features、额外
  frontend env、`--no-sign` 与 `--ci`。
- production 模式显式拒绝额外测试 feature 与测试 frontend env；smoke/gui-e2e
  模式继续带各自 feature。
- `scripts/build-tauri.mjs` 增加显式参数与 `--print`，把请求、观测和二进制哈希写
  入 build manifest。
- `.github/workflows/upgrade-e2e.yml` 的唯一当前版本 B 构建变为
  `node scripts/build-tauri.mjs --mode smoke-evidence ...`。workflow 中不再出现
  手写 `pnpm tauri build`。
- 升级 harness 从 manifest 读取 `artifacts.binarySha256`，并与从 DMG 读回的
  `report.b.executableSha256` 比较；错字段曾导致报告看似有值但绑定到
  `undefined`，本轮以回归锁死。

**回归。** `build-contract.test.mjs` 14/14；升级构建身份 2/2；升级证据契约 21/21；
workflow env 契约 6/6，其中真实 `/bin/sh`→Node 断言同一 step 能读到
`B_MANIFEST`/`B_MANIFEST_SHA`，并断言 export 位于 Node 调用之前。

## 4. P1-03 · Windows/Linux GUI 是逐 case 资格门禁

**问题。** 两个原生 GUI job 使用 `continue-on-error`，workflow 的绿色状态不能
回答“哪些 case 真的运行并通过”。

**实现。**

- `scripts/gui-e2e-qualification.mjs` 读取每个 case 的报告：runId、invocationId、
  source SHA、完整 fingerprint、verdict、notRun 与声明的 gaps。
- 必需 case 固定为 `e2e-01…e2e-11` 与 `w4-visual`，共 12 项。
- 报告目录名可以长于 case 名（如 `e2e-10-sftp-two-host` 对应 `e2e-10`），但前缀
  匹配必须唯一，避免重复报告被静默选择。
- Windows/Linux workflow 在 `always()` 下生成并上传独立 qualification artifact。

**回归。** qualification 12 项、阻塞聚合 gate 4 项；`gui-workflow-triggers` 与
Windows runner 契约 19 项。判定规则是：缺失报告 `NOT_RUN`；混合 run/commit/
fingerprint/binary/manifest 或平台不符为 `FAIL`；只有声明缺口可 `PARTIAL`；
PARTIAL、NOT_RUN、BLOCKED_EXTERNAL 均退出非零；工作流 conclusion 从不进入 verdict。

## 5. P2-01 · W4 每张图像携带 invocation 身份

`e2e/gui/specs/w4-visual.e2e.mjs` 为每张截图写入：

```json
{
  "caseId": "03-ssh-form-validation-1440",
  "platform": "darwin",
  "sourceCommit": "full sha",
  "sourceFingerprint": "64 hex",
  "runId": "gui-…",
  "invocationId": "gui-…/w4-visual",
  "capturedAt": "RFC3339",
  "viewport": { "width": 1440, "height": 900 },
  "devicePixelRatio": 2,
  "semanticAssertions": ["…"],
  "verdict": "PASS"
}
```

缺失任一项时截图 verdict 变为 `NOT_RUN`，并进入 matrix 的 `notRun`；不会用空字符串
补成 PASS。本轮 W4 结果：

- 26 张截图，`identityComplete: true`；
- 每张 `verdict: PASS`，`failures: []`，`notRun: []`；
- Focus 1440×900 = 172×47，1024×768 = 120×39；
- rAF 实际执行，两个宽度均已测量；
- Hosts 空搜索与 SSH 表单必填项内联错误均已捕获；
- Windows/Linux 与 100/125/150% 缩放仍不在本机结论内。

## 6. P2-02 · 冷启动样本与完整候选身份

**问题。** 旧 n=20 是二十次裸 stopwatch 调用的输出，缺少 `sampleIndex`、环境与
候选身份；为了汇总曾手工补字段。这是改历史证据，不是重新测量。

**实现。**

- 新增 `scripts/run-cold-start-local-sample.mjs`：与远端 stress 采样同形，记录
  样本序号、完整 source SHA、完整 fingerprint、binary hash、timeout、环境和
  每个阶段。
- `summarize-cold-start-samples.mjs` 要求 64-hex fingerprint，并支持
  `--expected-source-fingerprint`；短值 fail closed。
- 采样入口纳入 `FINGERPRINT_PATHS`，采样器本身的变化也会使旧证据失效。
- 两处 Git 读取只接受完整 40-hex SHA；缩写或符号 ref 记为 `null` 并由 expected
  check 拒绝。

**结果。** 20 个样本连续编号 1..20，全部带同一 `sourceFingerprint=e3afa319…` 与
`binarySha256=638c1439…`。`RELIABILITY_PASS`，20/20；min 1.425 s、median 1.458 s、
p95 2.660 s、max 3.068 s。证据目录：

```text
docs/verification/2026-12-04-macos-cold-start-current-n20/
├── README.md
├── build-manifest.json
├── binary-sha256.txt
├── result.json
└── samples/sample-01.json … sample-20.json
```

## 7. 旧 fingerprint 的本机验收（诊断，不是当前候选）

### 7.1 构建身份

| 项 | 值 |
| --- | --- |
| build mode | `smoke-evidence` |
| features | `custom-protocol`, `smoke-probe`, `smoke-vault-probe` |
| frontend env | smoke build + 1.5 s migration delays + vault probe |
| profile | release |
| DMG | `Termius_0.0.1-dev.9-local_aarch64.dmg` |
| DMG SHA256 | `bd6febb7956ea63814ff7be3a48a48d834181c0cf3c00eb150112966133ea3e1` |
| binary SHA256 | `638c14392c08e7054e44601fe7c72301177a162d9551665f82da13c6ed29300a` |

manifest 同时记录 `observed.hasSmokeProbe: true` 和 `hasGuiE2E: false`；它不是
shipping binary。

### 7.2 升级与恢复

```text
node scripts/verify-install/check-upgrade-evidence.mjs --require-contract \
  docs/verification/2026-12-04-macos-upgrade-current/{normal,downgrade,corrupt-db,read-only-data-dir}/upgrade-report.json
```

| 场景 | 结果 | checks |
| --- | --- | --- |
| normal A→B | PASS | 21 |
| B→A downgrade read | PASS | 26 |
| corrupt DB | PASS | 17 |
| read-only data dir | PASS | 21 |

四份报告均记录 `sourceSha=08b4c8e8…`、`bBuild.sourceFingerprint=e3afa319…`、
`bBuild.artifactBinarySha256=638c1439…`，且与 `b.executableSha256` 一致；
`manifestSha256=49b10e5b…` 在 sidecar 与报告两侧相同。正常、降级与恢复的字段级
数据、Team Sync 本地表、Vault fixture 与备份读取通过；corrupt 与 read-only
分别证明原文件集保留、错误被应用记录、恢复后迁移成功。

### 7.3 GUI 与 W4

旧 artifacts 的逐 case 结果（旧脚本口径）如下；这些文件来自 12 个独立的单 spec
调用，新资格规则会正确拒绝混合 `runId`：

```text
旧脚本错误汇总: PASS（已废弃）
requiredCases: 12
passed: 10   partial: 2   failed: 0   notRun: 0
e2e-01 PASS  e2e-02 PASS  e2e-03 PASS  e2e-04 PARTIAL
e2e-05 PASS  e2e-06 PARTIAL  e2e-07 PASS  e2e-08 PASS
e2e-09 PASS  e2e-10 PASS  e2e-11 PASS  w4-visual PASS
```

修复后的新规则对同一目录返回 `FAIL`，`passed: 1`、`failed: 11`，退出码 1。旧的
`docs/verification/2026-12-04-macos-gui-qualification-local.json` 只能作为历史诊断，
不能作为候选资格。

两个 PARTIAL 的缺口是 spec 自己声明的：e2e-04 的真实模型为
`BLOCKED_EXTERNAL`，Snippet 草稿由 e2e-05 覆盖；e2e-06 的原生文件对话框与高 RTT
为外部缺口，真实字节路径已由关闭 Dock 后的上传覆盖。所有 case 报告都带同一
source commit、fingerprint 与 binary hash，但 `invocationId` 分别属于 12 个不同的
单 spec run，因此不能组成一次候选资格。

W4 矩阵位于 `e2e/gui/artifacts/w4/w4.json`；PNG 在采集瞬间替换本机用户名/主机名，
截图后恢复 DOM。该脱敏是采集时完成的，不是事后 OCR 修改。

### 7.4 冷启动

见 §6。这个数字与早先 dev.5 / dev.7 / dev.8 的运行不可混用；它是唯一绑定
`e3afa319…` 的 n=20。

### 7.5 单实例与运行时锁

`scripts/verify-install/single-instance-e2e.mjs` 在最终 GUI 二进制
`9be5fc03373ad6b9850ff94c27b241a9b37913142152ff95b453d59af8034ee2` 上通过 4 个场景：
第二个实例退出并激活首实例、只有一个数据库、SIGKILL 后新实例读回旧行并写入新行、
另一个 HOME 仍激活首实例（产品身份是全局的，不按数据目录隔离）。启动 tracing 日志与
窗口/托盘焦点在没有窗口服务器观察时保持 `NOT_RUN`，不把激活回调当成视觉证据。

## 8. 当前门禁

| 检查 | 结果 |
| --- | --- |
| `git diff --check` | PASS |
| `pnpm typecheck` | PASS |
| `pnpm lint` | PASS |
| `node scripts/check-source-size.mjs` | PASS（898 文件） |
| `pnpm --filter=@terminal/frontend test` | PASS（394 文件 / 3487 项） |
| `pnpm --filter=@terminal/frontend build:budget` | PASS（initial 132.55/240 KB，total 709.12/712 KB） |
| `pnpm verify:rust` | PASS（665 lib + 6 integration，34 ignored；`--all-targets --all-features`） |
| 脚本与 GUI fixture 测试 | PASS（1363 项，1354 pass，9 skipped，0 fail） |
| `render-readiness-matrix.mjs --check` | PASS |
| upgrade evidence contract | 4/4 PASS |
| GUI qualification（macOS local，旧 artifacts） | 新规则 FAIL（1 PASS / 11 FAIL；混合 runId），退出码 1；需整轮重采 |
| `check-verification-evidence --mode=integrity` | PASS（6 份） |
| `check-verification-evidence --mode=qualification` | **STALE**（7 个旧 fingerprint 问题） |

## 9. 未运行 / 外部阻断

- 六份正式 qualification evidence 仍绑定旧候选 `044155f1…`。本轮没有改历史
  `evidence-manifest.json`，也没有把本机报告写进六份 CI 证据。
- Windows/Linux 原生 GUI 资格、真实 Windows Credential Manager / Linux Secret
  Service、Windows 远端 Inspector、Windows 安装升级、Linux AppImage stock 启动。
- Apple 签名/公证、Windows Authenticode、Gatekeeper 首次启动、updater 运行时。
- 8 小时 soak、七天真人试用、物理键盘/IME、真实合盖唤醒与串口硬件。
- 非本机 100/125/150% 缩放与两平台参考图缺失的 windows 视觉偏差。

这些项保持 `NOT_RUN` 或 `BLOCKED_EXTERNAL`；旧候选的单 spec 结果不表示 Windows/Linux
通过，旧本机 20/20 冷启动也不表示新 fingerprint 的三平台候选冻结。
