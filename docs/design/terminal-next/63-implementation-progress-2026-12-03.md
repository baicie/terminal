---
status: implementation-progress
updated: 2026-12-04
scope: "ds4.1-f 切片实施状态、自动化证据与未运行边界"
---

# ds4.1-f 实施进度（2026-12-03）

基线为 `main@f0bdfb04`，任务定义见 [62 · 实施任务与验收](62-delivery-plan.md)。本文件只记录**当前工作分支实际完成**的代码与证据；`PASS` 不外推到未运行的平台、真实 GUI 或外部设备。

## 状态表

| 切片 | 状态 | 实现与证据 |
| --- | --- | --- |
| L1 | ✅ IMPLEMENTED | 连接历史改为 `(started_at DESC, id DESC)` keyset 分页；真实 SQLite 251 行含同时间戳夹具三页无重无漏，清理保留收藏；日志页加载更多与确认清理。 |
| L2 | ✅ IMPLEMENTED | 统一 `LogEntry` 读模型；Transfer/App 来源；传输 attempt 按队列 id 独立，重试不覆盖旧失败；App Log 1,000 行 / 1 MiB / 单条 16 KiB 环形缓冲；logger 结构化 allowlist；来源切换与退订测试。 |
| L3 | ✅ IMPLEMENTED | Session 仅显式选择 Pane 后只读查看；xterm `onWriteParsed` 快照/增量，不写 PTY、不参与 ACK；切 Pane/重连清空；Follow 暂停与新记录数；10,000 行虚拟列表 DOM 有界。 |
| L4 | ✅ IMPLEMENTED | 详情/复制/导出统一再脱敏；导出预览按固定快照选行，Session 默认不选；导出改为 Rust `log_export` 原生会话：系统对话框在 Rust、同目录临时文件、flush/sync 后原子 rename，取消/失败保留原目标，capability 未放宽；前端 17 文件 / 77 项、Rust 4 项通过；真实系统对话框 NOT_RUN。 |
| W1 | 🟡 PARTIAL（GUI 证据） | 当前源码指纹 `e3afa319…` 重跑：**e2e-02 5/5 PASS（rAF 实际运行；1440/1280/1024/900/768/640 实际 cols 112/92/60/67/65/72，rows 47）**；e2e-03 11/11 PASS（notRun 0；原生文件选择器已由 e2e-06/e2e-10 的路径替换覆盖）、e2e-04 5 pass（notRun 2 真实模型/Snippet 由 e2e-05 覆盖）、**e2e-06 8/8 pass（notRun 3：原生对话框 2 + 高 RTT 1；并发上传 maxRunning=3、6 个 8 MiB 文件双侧 SHA 一致；关闭 Dock 后 6,291,456 B 上传远端 SHA 匹配）**、e2e-10 PASS。PARTIAL 仅来自 spec 声明的外部缺口，rAF/1024 cols 与并发 UI 上传缺口已关闭。 |
| W2 | ✅ IMPLEMENTED | Host 详情 Sheet、组筛选、选择模式与批量标签/移动/删除；预览不建连；同名 Host 按 ID；局部失败保留选中行。 |
| W3 | ✅ IMPLEMENTED | Settings 深链 `?tab=&field=`、Palette Settings 结果组、IME 组字保护、搜索 query generation、禁用动作原因、无结果清空；设置页拆分后通过 source-size。 |
| W4 | ✅ PASS（macOS 当前源码） | 当前指纹 `e3afa319…` 的 8 画面（01–06、09–10）共 26 张截图；桌面 Title Bar + Tab Bar 含 back/forward、breadcrumb、居中宽搜索、Split、Settings；Palette 改为 768px、类型分组、逐行快捷键 chips 与 Open/Switch scope 动作条，并修复输入被重置及命令不可搜索的缺陷；Hosts 空搜索与 SSH 表单必填项内联错误已捕获；spec 已纳入 `afterEach`/`currentTest.state` 失败收集门禁。**harness 在检查 rAF 前显式 `window.focus()`；Focus 1440=172×47、1024=120×39（门槛 120/80 均 PASS），`failures: []`、`notRun: []`，逐图 `identityComplete: true`。** 截图在 `shot()` 采集瞬间把 DOM 中的本机用户名/主机名替换为 `e2e`/`e2e-host`，并对每个 xterm 实例设置中性 prompt 后清屏；截图后恢复 DOM，矩阵读数仍由同一 probe 采集，OCR 复核 26 张 PNG 无本机身份命中。9 条视觉 deviations（01 原生 chrome/密度、10 的 Open in Tab/Split/Favorites/Recent 等）已记录，不判布局缺陷；Windows/Linux GUI 与 100/125/150% 缩放仍在 D2 外部验证。 |
| C1 | ✅ IMPLEMENTED | Host Summary 与独立 Test Connection；复用 launcher 的 HostKey/两跳路径；临时草稿、不建 Tab/Recent、晚到 session 关闭；真实 ssh-jump E2E 12/12 PASS；真实 GUI `e2e-11` PASS（编辑 seeded host → Test Connection success 206 ms；tabs 1→1，未建 remote Tab/Recent）。 |
| C2 | ✅ IMPLEMENTED | TS/Rust 共享 CredentialRef fixture；absent/valid/unknown-provider/provider-unavailable/unsupported-format/unsupported-version/malformed/empty-kinds/kind-not-allowed 可区分；旧 Vault 无 version 仍为 legacy generation 0；Host/Key/Model/导入接线。 |
| C3 | ✅ IMPLEMENTED | Rust 领域消费边界、单资源迁移 journal 与测试 provider；原子 owner+journal 提交、no-op/目标代际 reservation、写入失败清理；6 阶段崩溃点重试与并发冲突测试 11 项通过；真实 OS provider 与进程 kill 矩阵 NOT_RUN。 |
| C4 | ✅ IMPLEMENTED（macOS） | `system-keychain` 使用 `security-framework`；读写走 spawn_blocking；状态探测只读 Keychain 状态位、不读条目/不弹框；本地 profile UUID 原子创建；Settings 显示 available/locked/denied/unavailable/unsupported；当前源码真实隔离 Keychain 2/2 PASS（`kSecUseKeychain` + `kSecMatchSearchList` 临时钥匙串：create/write/read、reopen 同钥匙串读回、**独立子进程重启读取**、锁定后拒绝读取、解锁恢复、remove；默认/search list 不变，证据 `docs/verification/2026-12-04-macos-keychain-isolated.txt`）；签名候选升级读回 NOT_RUN。 |
| C5 | ✅ IMPLEMENTED（Windows NOT_RUN） | `windows-credential-manager`：generic credential、2,048 字节分块 + manifest 最后写、按序回读/总长/UTF-8 校验、失败只清理本次块；macOS 可跑的核心测试 7/7 PASS，最小 Windows FFI `cargo check --target aarch64-pc-windows-msvc` PASS；真实 Windows Credential Manager 创建/重启/升级读回 NOT_RUN。 |
| C6 | ✅ IMPLEMENTED（Linux NOT_RUN） | `secret-service`：默认 collection、精确非秘密属性、重复匹配 fail-closed、资源/代际 reservation、状态分类；macOS 可跑核心测试 6/6 PASS；全量 Rust 573 PASS；真实 Linux bus/锁定/重启/窗口绑定与 D-Bus prompt NOT_RUN；生产命令待 C7 接线。 |
| C7 | ✅ IMPLEMENTED | Host/Key/Model provider 选择、双向显式迁移与重绑；`session_create_ssh_saved` 由 Rust 重读 host/jump 行并经 Vault 或系统 provider 解出秘密直接建连（无通用 read-secret IPC）；系统 ref 前端不再 Vault 读取；迁移→断开→重连、Host password/key/cert、SSH key、jump 配置、模型 key 消费均有测试；真实系统 provider/GUI/双 sshd NOT_RUN。 |
| C8 | ✅ IMPLEMENTED | 导入替换冲突：同 ID 异目标/异公钥强制清空本机 ref，伪造 bound ref 被拒；cleared/preserved/rebound 分列；系统 provider ref 导出剥离本机 profileId；备份 manifest 记录 profile/外部凭据范围，恢复逐 kind 探测并给出 need-rebind；未来 manifest/schema 拒绝；全量 Rust 659 lib + 6 integration（34 ignored）、前端 393 文件/3485 项通过；真实系统 provider/GUI/备份环境 NOT_RUN。 |
| X1 | ✅ macOS PASS | 当前源码 `e2e-05` 6/6 PASS：从 Settings 启用、捕获选区为草稿、命名保存到数据库、关闭重开仍在、停用/重启用正确、关闭 Dock 后同 PTY 继续回显；Windows/Linux GUI NOT_RUN。 |
| X2 | ✅ IMPLEMENTED（审计） | 扩展上下文只有 selected-text 读取与审批请求；新增边界审计测试否定通用 SQL/FS/Secret/PTY/IPC 入口；停用代际、错误会话、重放审批由既有对抗测试覆盖。 |
| A1 | ✅ IMPLEMENTED | AI 最终稿编辑器、原文恢复、UTF-8 字节数、空/超限/IME 保护；发送前无 IPC。 |
| A2 | ✅ IMPLEMENTED | 真 SHA-256(UTF-8) 前后端 KAT；approvalVersion 2；endpoint/model/profile 目的地绑定；同 origin HTTPS 重定向；真实模型 NOT_RUN。 |
| A3 | ✅ IMPLEMENTED | 四类动作、取消、重试（重新审阅而非静默重发）、显式 Snippet 保存、关闭即取消、feature-off 明确状态；真实 GUI/IME/模型 NOT_RUN。 |
| I1 | ✅ IMPLEMENTED | Rust 固定 detect/linux/darwin probe 意图；requestId 精确取消；面板 source/单位/时间/缺项；真实 sshd probe 与交互 shell 回归 PASS；**真实 GUI `e2e-04` 用系统 `ssh` 独立读数比对：kernel 一致、uptime 1295m vs 1295m（±2m 容差）**；Windows 远端仍 NOT_RUN。 |
| I2 | ✅ IMPLEMENTED（代码） | Windows 远端 `detect-windows` 回退与固定 PowerShell `-EncodedCommand` 只读采样；缺 PowerShell/权限/未知 OS 走结构化失败；真实 Windows 远端 NOT_RUN。 |
| D1 | 🟡 PARTIAL | 全量前端 393/3485、全量 Rust 659 lib + 6 integration（34 ignored）、脚本与 GUI fixture 1352 项（1343 pass / 9 skipped / 0 fail）、Team Server 124、日志/布局/设置 267、Team/Sync/Known Hosts/转发/串口 114、导入/备份/恢复 71 均 PASS；bundle budget 最终 initial 132.54/240 KB、total 708.96/712 KB PASS。旧库→当前/旧客户端→新 schema/快照/中断恢复经 `db-schema-upgrade-compat.test.mjs` 真实 SQLite 4/4 PASS。当前源码 gui-e2e 二进制 `9be5fc03…` 单实例 4 场景 PASS（`docs/verification/2026-12-04-macos-single-instance-current.json`）。**macOS 本机真实升级链 PASS**：fingerprint `e3afa319…`、B `0.0.1-dev.9-local`（DMG `bd6febb7…`、binary `638c1439…`、manifest `49b10e5b…`）normal 21 checks、downgrade 26、corrupt-db 17、read-only 21 全部 PASS；`check-upgrade-evidence --require-contract` 4/4，且 payload executable 与 manifest binary 一致。未闭合：正式 qualification evidence 仍绑定旧指纹 `044155f1…`；候选 hosted-runner 构建未重跑，Linux/Windows 安装与签名 NOT_RUN。 |
| D2 | 🟡 PARTIAL | macOS arm64 当前源码已采 W1/W4 GUI、第一终端 n=20（fingerprint `e3afa319…`，20/20 PASS，median 1.458 s、p95 2.660 s、max 3.068 s）和 100 轮 palette RSS `FLAT`；GUI 资格 12 case 为 10 PASS / 2 声明缺口 PARTIAL / 0 FAIL / 0 NOT_RUN；Core 三平台候选冻结、Windows/Linux GUI、100/125/150% 缩放与七天真人试用仍未完成。 |
| D3 | ⛔ BLOCKED_EXTERNAL | 缺 Apple/Windows 签名身份、公证服务与生产 updater 密钥；真实安装/更新/回退 NOT_RUN。 |

## 当前自动化结果

| 门禁 | 结果 |
| --- | --- |
| `pnpm typecheck` | PASS |
| `node scripts/check-source-size.mjs` | PASS（898 个生产文件） |
| `pnpm --filter=@terminal/frontend build:budget` | PASS：total 708.96 / 712 KB，initial 132.54 / 240 KB |
| L1/L2/L3 日志测试 | 135 项通过（含 10,000 行 DOM 有界、脱敏、订阅释放） |
| L4 日志详情/导出 | 前端 17 文件 / 77 项、Rust `log_export` 4 项通过（固定快照、Session 默认排除、原子替换、取消/失败恢复原文件） |
| W2 Hosts | 25 文件 / 168 项通过 |
| W3 Settings/Palette | 11 文件 / 84 项通过 |
| C1 Host 与 Test Connection | 11 文件 / 66 项通过；真实 ssh-jump 12/12 PASS；真实 GUI `e2e-11` 1/1 PASS |
| C2 CredentialRef | TS 27 文件 / 254 项；共享向量 36 项；Rust 52 + 5 + 3 项 |
| C4 macOS Keychain 隔离 | 2/2 PASS：临时 keychain create/write/read、reopen、独立子进程重启读回、锁定拒绝、解锁恢复、remove；默认 keychain 与 search list 未改变 |
| X1 扩展链路 | 16 文件 / 162 项通过 |
| X2 边界审计 | 3 项通过 |
| A1/A2/A3 AI | 14 文件 / 153 项通过；`check-ai-isolation` 6 断言 PASS |
| I1/I2 Inspector | 5 文件 / 64 项通过；真实 sshd probe E2E PASS；真实 GUI 独立读数比对 PASS（kernel/uptime）；`cargo test --lib inspector` 6 项通过；Windows 远端 NOT_RUN |
| `cargo test --lib --features ai ai::` | 59 项通过 |
| 旧库升级兼容 | `node --test scripts/db-schema-upgrade-compat.test.mjs` 4/4 PASS（真实 SQLite：快照、旧库升级、旧客户端读写、迁移中断恢复） |
| T22 短时 RSS 曲线 | `DDQ08_ONLY=B-palette DDQ08_ROUNDS=100`：100/100 轮、100 个采样点、`FLAT`（最终 29.3 MB < 前半峰值；120,144 ms）；8h soak 仍 NOT_RUN |
| 单实例（当前源码） | GUI 二进制 `9be5fc03…` 的 4 场景 PASS：第二实例退出并激活首实例、单 DB、SIGKILL 后重启读回/写入、跨 HOME 仍激活首实例；启动日志与窗口聚焦 NOT_RUN（无窗口服务器观察），证据 `docs/verification/2026-12-04-macos-single-instance-current.json` |
| 脚本门禁 | 1352 项 / 1343 pass / 9 skipped / 0 fail（含 GUI fixture） |
| 全量前端 | 393 文件 / 3485 项通过 |
| 全量 Rust | 659 lib + 6 integration passed / 0 failed / 34 ignored（`pnpm verify:rust`，`--all-targets --all-features`） |
| `pnpm lint` | PASS |
| Team Server | 27 文件 / 124 项通过，Prisma/lint/typecheck/build 全通过 |
| macOS 当前源码升级 | fingerprint `e3afa319…`：normal 21 / downgrade 26 / corrupt-db 17 / read-only 21 checks PASS；`check-upgrade-evidence --require-contract` 4/4 |
| GUI 12-case 资格 | fingerprint `e3afa319…`、GUI binary `9be5fc03…`：10 PASS / 2 声明缺口 PARTIAL / 0 FAIL / 0 NOT_RUN |
| 第一终端冷启动 | fingerprint `e3afa319…`、smoke binary `638c1439…`：20/20 PASS，median 1.458 s、p95 2.660 s、max 3.068 s，timeout 10 s |

## 当前源码 macOS GUI 证据

- 源码指纹 `e3afa319ae1c2284cd5aeca3d4566f48a5d795a5a4bd945556cc09fe964cfd6a`；GUI binary SHA `9be5fc03373ad6b9850ff94c27b241a9b37913142152ff95b453d59af8034ee2`；runtime preflight PASS。
- `e2e-01`：PASS，6/6（真实 PTY prompt、回显与 cols/rows）。
- `e2e-02`：**5/5 PASS**；rAF observed，1440/1280/1024/900/768/640 实际 cols 112/92/60/67/65/72，rows 47。
- `e2e-03`：11/11 PASS，notRun 0；传输路径由 e2e-06（含关闭 Dock 后上传）与 e2e-10 覆盖。
- `e2e-04`：5 pass，PARTIAL，notRun 2（真实模型 BLOCKED_EXTERNAL；Snippet 草稿由 e2e-05 覆盖）；含真实 PTY `W1_BEFORE → W1_AFTER` 回显。
- `e2e-06`：8/8 pass，PARTIAL，notRun 3（原生文件对话框 ×2、高 RTT ×1）；并发 UI 上传 PASS（maxRunning=3、queued 已观测、6 个 8 MiB 文件双侧 SHA 一致）；关闭 Dock 后上传仍完成（6,291,456 B，远端 SHA 匹配）。
- `e2e-05`：PASS，6/6，Snippet 启用到保存/重启/停用/PTY 回显。
- `e2e-07`：PASS，2/2；关闭端口被分类为 `unreachable` 而非 host-key 问题，拒绝凭据后终端 overlay 有文本。
- `e2e-08`：PASS，1/1，真实 WebView 大输出持续消费。
- `e2e-09`：PASS，1/1，重复 GUI 工作下资源曲线有界。
- `e2e-10`：PASS，1/1，两 Host 上传/下载/切 Tab/关闭 A 不影响 B。
- `e2e-11`：PASS，1/1，真实 GUI 编辑 seeded host 后 Test Connection 成功（206 ms），tabs 1→1、remote 0→0，无残留 Tab/Session。
- 第一终端冷启动：fingerprint `e3afa319…` 的 current-source smoke binary 20/20 PASS，median 1.458 s、p95 2.660 s、max 3.068 s，全部在 10 s 内；每个样本自带序号、完整 SHA/fingerprint、binary hash、timeout 与环境；证据 `docs/verification/2026-12-04-macos-cold-start-current-n20/result.json`（插桩构建，非 shipping binary）。
- `e2e-02` 的实际 cols 与 predictedCols 一致且 rAF 已实际执行；Focus-only 120/80 门槛在 W4 的 172/120 实测中通过。

W4 证据与上述同指纹：`e2e/gui/artifacts/w4/w4.json`，8 画面 26 张截图；每张带完整 `sourceCommit/sourceFingerprint/runId/invocationId/capturedAt/viewport/devicePixelRatio/semanticAssertions/verdict`，`identityComplete: true`；Title Bar + Tab Bar、back/forward、breadcrumb/搜索/Split/Settings、Palette 768px 类型分组/快捷键 chips/Open-Switch scope 动作条均已实测；Hosts 空搜索与 SSH 表单必填项内联错误均已捕获；**Focus-only 1440×900=172×47、1024×768=120×39，均超过门槛**；`failures: []`、`notRun: []`，`deviations` 9 条已记录，W4 macOS 当前源码判定 **PASS**；Windows/Linux GUI 与 100/125/150% 缩放仍在 D2 外部验证。
PNG 已在采集时做身份脱敏：DOM 文本替换为 `e2e`/`e2e-host`，所有终端使用 `e2e@terminal` prompt，截图后恢复真实 DOM；OCR 复核 26 张图无本机用户名/主机名命中。

## 未运行 / 外部阻断

- W4 的 01 原生窗口 chrome/密度与 10 的 Open in Tab/Split、Favorites/Recent 等 9 条 deviations；100/125/150% 缩放与 Windows/Linux GUI。
- 真实 macOS Keychain / Windows Credential Manager / Linux Secret Service 创建、拒绝、锁定、重启、升级读回；真实 Windows 远端 Inspector、双 sshd Jump + 系统凭据、真实模型与真实 Vault 解锁生成。
- D1 qualification evidence 仍绑定旧指纹 `044155f1…`；当前工作树无法在未授权提交/CI dispatch 的前提下合法重采六份 `github-actions` 证据，因此保持 PARTIAL，不用本地日志伪造成 CI provenance。macOS 本机真实 A/B、降级、corrupt 与 read-only 已 PASS（见 `docs/verification/2026-12-04-macos-upgrade-current/`）；候选 hosted-runner 复跑、Linux/Windows 安装与签名未运行。当前源码单实例 PASS 见 `docs/verification/2026-12-04-macos-single-instance-current.json`。
- 8h soak、Windows 安装升级、签名/公证、updater 运行时与七天真人试用（D2/D3 BLOCKED_EXTERNAL）。

## 当前环境判定

当前工作树可执行的实现与验收范围已完成：L1–L4、W1–W4、C1–C8、X1–X2、A1–A3、I1–I2 均有生产实现和对应测试；macOS 当前源码已有 W1/W4 GUI、C1/C4、单实例、第一终端 n=20 与真实 dev.1→当前升级链证据。剩余项只属于未被授权或当前机器不具备的外部状态：六份 CI qualification 证据重采、Windows/Linux GUI/安装/凭证/Inspector、签名/公证/updater 与七天真人试用；它们分别保持 `NOT_RUN` / `BLOCKED_EXTERNAL`，不得用本机替代证据提升为 PASS。
