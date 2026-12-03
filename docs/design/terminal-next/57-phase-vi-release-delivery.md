# Phase VI — Release Delivery & Operational Acceptance

日期: 2026-12-03

## 1. 基线与候选

| 项 | 值 |
| --- | --- |
| Phase V 基线 main | `d75ddbb971a445ef13c6a6919c670a834b80857c` |
| 候选分支 | `feat/phase-vi-release-delivery` |
| 候选代码头 | `30fb7ac5` |
| PR | #216 |
| 合并后代码 main | `83e4d4fa850a3ca218e0bbf695e379812b66091b` |
| 正式证据 run | `46965578393` |
| 正式证据 fingerprint | `044155f10f9255962c55e967683ccad6afbcced823eac75041fc47b6178de72d` |

PR #216 的 required check 通过。26 个检查中 25 个 success；唯一失败是
非 required 的 `macOS current-version upgrade and recovery`，在既有
single-instance database/schema 等待处超时，重跑同样失败。它不是产品代码或
RESET 验收失败，也不能被写成升级 PASS。

## 2. TASK 49 — RESET_TO_DEFAULT

### 2.1 实现

新增真实 GUI 验收：

- `e2e/gui/specs/ddq16-reconnect-reset.e2e.mjs`：双字段、单字段、Reset 后未保存。
- `e2e/gui/specs/ddq16-reconnect-reset-stage-a.e2e.mjs`：配置、保存、Reset、保存。
- `e2e/gui/specs/ddq16-reconnect-reset-stage-b.e2e.mjs`：新进程、新 WebDriver
  session、同 profile，读取 GUI 与 SQLite。
- `e2e/gui/fixtures/reconnect-settings.mjs`：真实 GUI 操作与 SQLite
  `json_type` + `Object.hasOwn` 读取。

SQLite 读取区分：

- 不存在的键：`json_type = null` 且 `Object.hasOwn = false`；
- 显式 JSON null：`json_type = "null"` 且 `Object.hasOwn = true`；
- 空字符串、0、默认数值分别保留其 JSON 类型，不被折叠成 null。

### 2.2 三平台结果

Native GUI E2E run `47046330171`：

| 平台 | 结果 | 用例 |
| --- | --- | --- |
| macOS | PASS | 84/84 |
| Linux | PASS | 84/84 |
| Windows | PASS | 84/84 |

三平台均为 **18 PASS / 7 PARTIAL / 0 FAIL**，25 specs。

`ddq16-reconnect-reset`、`ddq16-reconnect-reset-stage-a`、
`ddq16-reconnect-reset-stage-b` 三平台全部 PASS。

### 2.3 五项分别记录

| 项 | 结果 | 证据 |
| --- | --- | --- |
| `CLEAR_FIELD_TO_DEFAULT` | PASS（real GUI，三平台） | 清空 attempts 并保存后，attempts 变为 null，delay 仍为 250；旧 DDQ16 reader 无法区分 absent 与显式 null |
| `EXPLICIT_RESET_TO_DEFAULT` | PASS（real GUI，三平台） | 两个键均 `Object.hasOwn=false`；不是写入 5/500 |
| `RESET_CANCEL_BEHAVIOR` | PASS | Reset 后离开不保存，重新打开仍显示持久化的 4/300 |
| `RESET_PERSISTENCE` | PASS | 保存 Reset 后键从 SQLite JSON 删除；Stage B 新进程仍为空字段 + 默认 placeholder |
| `DEFAULT_POLICY_APPLICATION` | PASS（unit/manager evidence） | `reconnectPolicyFromSettings({})` 与 manager fallback 已有单测；未用 WebDriver 推断毫秒级 delay |

## 3. TASK 48 — 冻结保护

- 新增/修改仅限 E2E、脚本、工作流和文档；没有生产产品代码改动。
- 新 E2E 文件不在正式证据 fingerprint 路径内，六份证据 fingerprint 保持不变。
- `check-verification-evidence.mjs --mode=qualification` 仍为 6/6 PASS。
- 已通过矩阵生成器更新 `55-rc-readiness-matrix.md`，未手改生成表。

## 4. TASK 50 — Windows 环境准入

新增：

- `scripts/verify-install/windows-environment-preflight.ps1`：只读收集身份、SID、
  profile、桌面、WebView2、安装/注册表 scope。
- `scripts/verify-install/windows-environment-preflight.mjs`：纯判定
  `safeToInstall` 与 blockers。
- 7 项负向单测。

Upgrade E2E 的 Windows profile isolation job 已通过；共享 runner 被正确拒绝，
报告保留 `REFUSED_SHARED_RUNNER_PROFILE`，没有安装或删除任何真实 profile。

当前状态：

```
WINDOWS_INSTALL_UPGRADE = NOT_RUN / BLOCKED_EXTERNAL_WINDOWS_ENVIRONMENT
```

## 5. TASK 51 — Windows NSIS A→B 与安装器身份

历史 `dev.1 -> dev.2` Windows job 只证明历史升级，不等于当前候选完成升级。
真实 B 必须是本轮冻结候选源码构建的 NSIS 安装器。

当前没有一次性 Windows VM / 专用 runner，因此：

- 未执行当前候选 A→B；
- 未执行升级后真实 GUI 使用；
- 未执行卸载/重装；
- `INSTALLER_IDENTITY_CONSISTENCY` 只具备 unsigned 级别检查路径，
  没有 Authenticode 产物。

```
INSTALLER_IDENTITY_CONSISTENCY = NOT_RUN / BLOCKED_EXTERNAL_SIGNING
```

## 6. TASK 52 — 8 小时 Soak

30m / 2h 三平台 PASS 结果保留。8h 需要连续 28,800,000 ms workload，
GitHub-hosted 单 job 6 小时上限无法支持；现有 workflow 在 hosted runner
上会 fail closed。

```
GUI_SOAK_8H = NOT_RUN / BLOCKED_EXTERNAL_LONG_RUNNING_RUNNER
```

准备文档：`docs/design/terminal-next/phase-vi/gui-soak-8h.md`。

## 7. TASK 53 — Signed Release

当前只有：

- `unsigned-qa`；
- 需要密钥但尚未配置的 `updater-signed`。

没有 Apple Developer ID / notarization 凭据、Windows Authenticode 身份或
生产 updater 密钥；`tauri.conf.json` 的 updater pubkey 仍是占位符。

```
SIGNED_RELEASE = BLOCKED_EXTERNAL
SIGNED_PUBLIC_RELEASE_READY = NOT_READY
```

准备文档：`docs/design/terminal-next/phase-vi/signing-preflight.md`。

## 8. TASK 54 — 人工验收

已交付：

- Windows 物理键盘 / IME 专项；
- 七天真实日用计划；
- candidate identity 模板；
- 反馈模板与 P0/P1/P2 分级；
- 隐私边界。

Agent 未代替真人执行：

```
MANUAL_KEYBOARD_ACCEPTANCE = NOT_RUN
MANUAL_7DAY_ACCEPTANCE = NOT_RUN
```

准备文档：`docs/design/terminal-next/phase-vi/manual-acceptance.md`。

## 9. TASK 55 — 最终矩阵

| 指标 | 结果 |
| --- | --- |
| PASS | **27** |
| NOT_RUN | **6** |
| 总 requirement | **33** |
| 当前环境可执行 | **27/27 = 100%** |
| 全部正式验收 | **27/33 = 81.8%** |

剩余 6 项：

- `GUI_SOAK_8H`
- `INSTALLER_IDENTITY_CONSISTENCY`
- `WINDOWS_INSTALL_UPGRADE`
- `SIGNED_RELEASE`
- `MANUAL_KEYBOARD_ACCEPTANCE`
- `MANUAL_7DAY_ACCEPTANCE`

## 10. 准入判定

| 等级 | 判定 |
| --- | --- |
| `CORE_FEATURE_IMPLEMENTATION` | PASS |
| `INTERNAL_QA_READY` | READY |
| `INTERNAL_RC_READY` | READY |
| `AUTOMATED_RC_ACCEPTANCE` | PARTIAL — 4 项外部环境/签名阻塞 |
| `CORE_DAILY_DRIVER_READY` | NOT_READY — 仅剩两项真人验收 |
| `SIGNED_PUBLIC_RELEASE_READY` | NOT_READY / BLOCKED_EXTERNAL |

## 11. 停止条件

TASK 49 已完成，当前环境可执行自动化达到 27/27。剩余全部工作依赖：

- 一次性 Windows 环境；
- 长时间 Runner；
- 合法签名身份；
- 真人键盘与七天日用。

因此停止继续扩展代码任务，不降低准入规则，不伪造外部或人工结果。
