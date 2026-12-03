# Phase V — Final Qualification

日期: 2026-12-03

## 1. 基线与候选

| 项 | 值 |
| --- | --- |
| main 基线 | `2feec5f7`（PR #214 squash merge） |
| 候选分支 | `feat/rc-v-final-qualification` |
| 候选代码头 | `2f406b51`（本报告与其后的文档提交在 PR #215） |
| PR | #215 |
| PR checks | 19/19 success |

PR #214 在合并前为 `CLEAN`、19/19 checks 全绿；本轮审查覆盖 GUI verdict、
case ledger、runner、renderer lifecycle、Windows process discovery、restore pool
生命周期、readiness matrix 与 bundle budget。

## 2. 工程完成度

权威矩阵共 33 项：**26 PASS / 7 NOT_RUN**。

其中可自动执行且环境可用的项为 27 项，**26/27 = 96.3%**。唯一未完成的本地自动项是
`RESET_TO_DEFAULT`。其余 6 项是：

- 4 项外部/长时环境：Windows NSIS A→B、8h soak、签名身份、安装器身份。
- 2 项真人验收：物理键盘/IME、七天日用。

整体矩阵按全部 33 项计算为 **26/33 = 78.8%**；不能把外部阻塞或人工项算作自动通过。

## 3. CI 与三平台 GUI

| 平台 | GUI verdict |
| --- | --- |
| macOS | 15 PASS / 7 PARTIAL / 0 FAIL |
| Windows | 15 PASS / 7 PARTIAL / 0 FAIL |
| Linux | 15 PASS / 7 PARTIAL / 0 FAIL |

运行: PR checks `46970828209`（CI）与 `46970828282`（Native GUI E2E，job
`143784864661` / `143784865235` / `143784865482`）。

关键 PASS：

- `rc-task04-restore-stage-a` / `stage-b`: 1/1 each, 三平台 PASS。
- `e2e-10-sftp-two-host-isolation`: 三平台 PASS。
- `ddq12-interaction-during-output`: 3/3, 三平台 PASS。
- `rc-task23-reconnect-scenarios`: 5/5, 三平台 PASS。

7 个 PARTIAL 均有结构化分类：native file picker / WebDriver tab order /
physical input / diagnostic-only / covered-elsewhere。没有无原因 PARTIAL。

## 4. Restore 后新进程 GUI、Vault 与 SSH

`rc-task04-restore` 三平台事实全为 true：

```
RESTORE_GUI_APPLIED
ORIGINAL_PROCESS_EXITED
NEW_PROCESS_BOOTSTRAPPED
POST_RESTORE_GUI
POST_RESTORE_VAULT
POST_RESTORE_SSH
POST_RESTORE_COMMAND_EXECUTED
```

Stage A 通过 GUI 创建 Host、备份、删除 Host/snippet、修改 reconnect policy、
再通过 GUI 恢复。Stage B 是新进程和新 WebDriver session，验证 Host A、Host B 消失、
Snippet、reconnect policy、fixture identity key，并对真实 sshd 执行命令、读取独立输出行。

进程所有权使用 `--gui-e2e-owner=<runId/invocation>`；停止前复核 pid、startTime、
executable 和 marker，避免误杀同一二进制上的开发者实例。

## 5. Renderer 健康与回退

`renderer-health.ts` 现在独立表达：

```
initializing | ready | context_lost | invalid | unsupported | disposed
```

WebGL READY 的条件是 canvas 附着在 screenElement、context 存在且
`isContextLost() === false`。gl 缺失不再是 READY，会经过有界 INITIALIZING 再回退。
旧的 `EXPECTED_TEARDOWN` 已删除；任何非零 wdio 退出一律 FAIL。

## 6. SFTP 两 Host 隔离

`e2e-10-sftp-two-host-isolation` 三平台 PASS：

- Host A 上传唯一文件，Host B 根目录不出现该文件。
- Host B 下载已知文件，本地 SHA-256 与服务端一致。
- A/B/A 快速切换后 dock 不绑定错误 Host。
- 关闭 A 后 B 仍 connected，listing 仍可读。
- 原生文件选择器缺口仍明确保留；替换的仅是路径来源，路径之后是生产代码。

## 7. 动态重连

`policyEvidence` 分列四项：

- `NEXT_LADDER_POLICY_APPLICATION`: real GUI case B PASS。
- `MID_LADDER_CONTINUITY`: real GUI case E PASS。
- `MID_LADDER_DELAY_APPLICATION`: fake-clock unit PASS。
- `MAX_ATTEMPTS_SNAPSHOT`: fake-clock unit PASS。

不把 WebDriver 400ms 轮询量化误差伪装成毫秒级 delay 证明。

## 8. Runtime Preflight 与 Provenance

`run-gui-e2e.mjs` 在应用启动前校验：

- canonical throwaway profile；
- build manifest 的 `mode=gui-e2e` 与 `observed.hasGuiE2E`；
- binary SHA-256 与 manifest 一致；
- source fingerprint 与 manifest 一致。

每份 GUI evidence 写入 `provenance`：source fingerprint、binary SHA-256、
build manifest SHA-256、workflow run id、job id、runtime preflight result。

## 9. Current-source Evidence

real-machine matrix run `46965578393` 在 fingerprint
`044155f10f9255962c55e967683ccad6afbcced823eac75041fc47b6178de72d`
上重采六份证据、`evidence-manifest.json` 与 7 份 raw logs。

```
node scripts/check-verification-evidence.mjs --mode=qualification
Verification evidence gate passed (qualification mode) for 6 evidence file(s).
```

## 10. Soak

| 档位 | macOS | Linux | Windows |
| --- | --- | --- | --- |
| 30 min | PASS, 1800796ms / 447 cycles | PASS, 1800396ms / 511 | PASS, 1800325ms / 343 |
| 2 h | PASS, 7200067ms / 1798 cycles | PASS, 7200489ms / 1956 | PASS, 7200396ms / 1538 |
| 8 h | NOT_RUN | NOT_RUN | NOT_RUN |

30m/2h 的 5 个 phase 全部 `RAN`，每 phase 实际计数见 `soak-run.json`。
8h 超过 GitHub-hosted runner 的单 job 6 小时上限，需要自托管长时 runner。

## 11. 外部阻塞与人工项

- `WINDOWS_INSTALL_UPGRADE`: 无一次性 Windows profile/VM，`BLOCKED_EXTERNAL`。
- `SIGNED_RELEASE`: Apple notarization、Windows Authenticode、updater pubkey 缺失。
- `INSTALLER_IDENTITY_CONSISTENCY`: 需要真实签名产物做身份与哈希比对。
- `MANUAL_KEYBOARD_ACCEPTANCE`: 物理键盘、中文 IME、dead key、组合键。
- `MANUAL_7DAY_ACCEPTANCE`: 七天真实日用。
- `RESET_TO_DEFAULT`: 控件已实现且有单测，但本轮未在真实 WebView 点击。

## 12. 准入判定

| 等级 | 判定 |
| --- | --- |
| CORE_FEATURE_IMPLEMENTATION | PASS |
| INTERNAL_QA_READY | READY |
| INTERNAL_RC_READY | READY |
| AUTOMATED_RC_ACCEPTANCE | PARTIAL — Windows upgrade / 8h 为 BLOCKED_EXTERNAL，reset 未跑 |
| CORE_DAILY_DRIVER_READY | NO — blocked by RESET_TO_DEFAULT + 两项人工验收 |
| SIGNED_PUBLIC_RELEASE_READY | NO / BLOCKED_EXTERNAL |

最终结论：**INTERNAL_RC_READY 已达到；AUTOMATED_RC_ACCEPTANCE 与
CORE_DAILY_DRIVER_READY 尚未 READY；SIGNED_PUBLIC_RELEASE_READY 为
BLOCKED_EXTERNAL。**
