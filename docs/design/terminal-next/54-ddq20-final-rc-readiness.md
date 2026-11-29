# DDQ20 — 最终 RC 与正式发行资格

**十项分开判，不合并成一个状态。** 每项附：Source SHA、证据来源、平台、
覆盖范围、剩余限制、是否阻塞对应资格。

基线 `main = 944a8ad`；本轮改动在本分支（PR #188）。

---

## 判定总表

| # | 资格 | 判定 | 阻塞 |
| --- | --- | --- | --- |
| 1 | `CORE_FEATURE_IMPLEMENTATION` | **PASS** | 否 |
| 2 | `INTERNAL_QA_READY` | **YES** | 否 |
| 3 | `NATIVE_GUI_ACCEPTANCE` | **PARTIAL** | 否（对内部试用） |
| 4 | `HEADLESS_SSH_STABILITY` | **PASS** | 否 |
| 5 | `GUI_RESOURCE_STABILITY` | **PASS** | 否 |
| 6 | `WINDOWS_INSTALL_UPGRADE` | **NOT_RUN** | **是**（对公开发行） |
| 7 | `MANUAL_KEYBOARD_ACCEPTANCE` | **NOT_RUN** | **是**（对 `CORE_DAILY_DRIVER_READY`） |
| 8 | `MANUAL_7DAY_ACCEPTANCE` | **NOT_RUN** | **是**（对 `CORE_DAILY_DRIVER_READY`） |
| 9 | `CORE_DAILY_DRIVER_READY` | **NO** | — |
| 10 | `SIGNED_PUBLIC_RELEASE_READY` | **NO / BLOCKED_EXTERNAL** | — |

---

## 1. `CORE_FEATURE_IMPLEMENTATION` = PASS

| 项 | 内容 |
| --- | --- |
| Source SHA | `944a8ad` + 本分支 |
| 证据来源 | 前端 353 文件 / 3221 项、Rust 450 项、scripts 1028 项 |
| 平台 | 三平台编译通过（CI） |
| 覆盖范围 | 端子、SSH、SFTP、Vault、工作区、Snippet、端口转发、跳板、串口、串行、团队同步 |
| 剩余限制 | 实现完成不等于真机可用 —— 见第 3、7、8 项 |
| 阻塞 | 否 |

**依据**：每一项核心能力都有实现与至少一层自动化测试。这**不**表示它在真实
环境里好用，第 3 项衡量的才是那个。

---

## 2. `INTERNAL_QA_READY` = YES

| 项 | 内容 |
| --- | --- |
| Source SHA | `944a8ad` + 本分支 |
| 证据来源 | 本仓库全部门禁 + 真实环境 E2E |
| 平台 | macOS（完整）、Linux（DEB 完整、AppImage payload-only）、Windows（部分） |
| 覆盖范围 | 内部能够证明的都证明了；证明不了的列为 NOT_RUN 而不是猜成 PASS |
| 剩余限制 | 见 3、6、7、8 |
| 阻塞 | 否 |

**这个 YES 的含义要说清楚**：它是「内部有资格开始试用」，不是「可以发布」，
也不是「好用」。前几轮出现过把 `INTERNAL_QA_READY=YES` 读成「快好了」，
那会让人跳过真正决定成败的第 7、8 项。

---

## 3. `NATIVE_GUI_ACCEPTANCE` = PARTIAL

| 项 | 内容 |
| --- | --- |
| Source SHA | `944a8ad` + 本分支 |
| 证据来源 | `e2e/gui/specs/` 15 个 spec；`e2e/gui/artifacts/` 证据 |
| 平台 | macOS（阻塞门禁）、Linux / Windows（informational） |
| 覆盖范围 | 启动、布局、SFTP、dock、Snippet、真实字节传输、连接失败诊断、大输出、资源曲线、DDQ08 分阶段 soak、DDQ12 输出中交互、DDQ16 重连设置 |
| 剩余限制 | 以下几项只能真人做：中文 IME、dead key、物理键盘重叠输入、视觉观感 |
| 阻塞 | 否（对内部试用） |

**为什么是 PARTIAL 而不是 PASS**：GUI 自动化在本机受 `AXIsProcessTrusted: false`
限制，无法点击与键入；CI 上能点，但输入法、dead key、物理键盘重叠永远无法由
WebDriver 产生。这三项归第 7 项。

**本轮新发现并修掉的一个「绿了但没测」**：`e2e-09` 的 100 轮 GUI 工作从未真的
打开面板（`Meta+K` 在这个 build 上不生效，`ddq08` 已实测记录）。已改为派发真实
事件并每轮断言面板开/关。**这修正了此前「100 轮资源曲线」的部分解读**：
曲线本身是真的，但它描述的工作量被高估了。

---

## 4. `HEADLESS_SSH_STABILITY` = PASS

| 项 | 内容 |
| --- | --- |
| Source SHA | `944a8ad` + 本分支 |
| 证据来源 | 真实 sshd 矩阵、真实 OpenSSH sftp-server、DDQ09/10/11/12 |
| 平台 | macOS + Linux（真实 sshd）；Windows 仅 PowerShell/cmd |
| 覆盖范围 | 认证矩阵、跳板两跳、断连四形状（含目标腿）、会话隔离、输出中交互与中断 |
| 剩余限制 | Windows OpenSSH 服务、Pageant、串口硬件未测 |
| 阻塞 | 否 |

---

## 5. `GUI_RESOURCE_STABILITY` = PASS

| 项 | 内容 |
| --- | --- |
| Source SHA | `944a8ad` + 本分支 |
| 证据来源 | `e2e-09` 100 轮（macOS + Linux，进程外采样）+ DDQ08 五阶段 soak |
| 平台 | macOS + Linux + Windows（采样指标不同：Windows 用 `handleCount`） |
| 覆盖范围 | RSS / 描述符（或句柄）/ 线程 / CPU 时间的完整性门槛；进程身份追踪 |
| 剩余限制 | 只测 100 轮与五阶段，不是数小时的真实使用 |
| 阻塞 | 否 |

**采样口径**：`openDescriptors` 在 Windows 上无对应概念，用 `handleCount` 替代，
`openDescriptorsMeaning: null` 明确记录这一点。不用一个平台的语义去解释另一个。

---

## 6. `WINDOWS_INSTALL_UPGRADE` = NOT_RUN（阻塞公开发行）

| 项 | 内容 |
| --- | --- |
| Source SHA | 本分支 |
| 证据来源 | `scripts/verify-install/upgrade-e2e.mjs` 的 `runWindows`；CI job `windows-nsis-upgrade` |
| 平台 | Windows（`windows-latest`） |
| 覆盖范围 | 适配器已实现：隔离裁定 → 安装 A → 启动建库 → 种子 → 安装 B → 校验迁移 → 逐字段比对 |
| 剩余限制 | **共享 runner 上隔离预检正确拒绝，适配器每次都走 NOT_RUN 分支** |
| 阻塞 | **是** |

**这一项的判定从「代码不存在」变成了「环境不可得」。** 这个区别对下一步很重要：
它不再是开发任务，而是需要用户提供一次性 Windows VM 或专用账户。

需要的两样之一：

1. 一次性 Windows VM：`windows-isolation-check.ps1 -Mode disposable-vm`；
2. 专用 Windows 账户：`-Mode dedicated-user`，runner 以该账户运行。

两者都已在参数里。

---

## 7. `MANUAL_KEYBOARD_ACCEPTANCE` = NOT_RUN（阻塞 `CORE_DAILY_DRIVER_READY`）

| 项 | 内容 |
| --- | --- |
| Source SHA | 待试用构建 |
| 证据来源 | 无（`52-ddq18-manual-acceptance-checklist.md` Day 5） |
| 平台 | 真实 macOS 硬件 + 真实键盘 + 中文输入法 |
| 覆盖范围 | 目前只有自动化能覆盖的部分：`Ctrl+C`/`Ctrl+F`/`Tab`/Vim/tmux 可驱动 |
| 剩余限制 | **中文 IME、dead key、物理键盘重叠输入无法由任何脚本产生** |
| 阻塞 | **是** |

本机受 `AXIsProcessTrusted: false` 限制，GUI 点击与键入都不可用；
即便有权限，输入法的候选框与 dead key 行为也不在 WebDriver 的语义范围内。

---

## 8. `MANUAL_7DAY_ACCEPTANCE` = NOT_RUN（阻塞 `CORE_DAILY_DRIVER_READY`）

| 项 | 内容 |
| --- | --- |
| Source SHA | 待试用构建（发放时必须重新记录 HEAD） |
| 证据来源 | 无。`docs/daily-driver-scorecard` 的 `MANUAL_7DAY_ACCEPTANCE` 轴尚未被任何数据填充 |
| 平台 | 用户真实机器 |
| 覆盖范围 | 准备包见 `51-ddq17-seven-day-trial-package.md`；清单见 `52` |
| 剩余限制 | 需要用户本人七天真实使用 |
| 阻塞 | **是** |

`DATA_COVERAGE` 的阈值（5 个活跃日、每日 2 次会话）是**数据覆盖阈值**，
不是七天通过标准。即使达标，`MANUAL_7DAY_ACCEPTANCE` 仍需要人读那七天的问题记录
来判断。**不把三个状态合并**是 DDQ17 的明确要求。

---

## 9. `CORE_DAILY_DRIVER_READY` = **NO**

DDQ20 给出的五个条件，逐条对照：

| 条件 | 现状 |
| --- | --- |
| 真实用户日用完成 | ❌ 未开始 |
| 核心工作流可用 | ✅ 内部验证通过（第 4 项 PASS） |
| 没有未解释的 P0/P1 | ✅ 目前无已知未解释项 |
| 关键数据安全条件成立 | ✅ 备份/恢复/Vault/凭据边界均有门禁（第 15 项相关条目） |
| 人工验收符合现行规范 | ❌ 第 7、8 项 NOT_RUN |

**五条里两条不成立，所以是 NO。** 这不是保守，是条件本身写明了「这些条件真实满足
后才改为 YES」。

---

## 10. `SIGNED_PUBLIC_RELEASE_READY` = **NO / BLOCKED_EXTERNAL**

| 需要 | 现状 |
| --- | --- |
| Apple Developer ID | 无 |
| macOS notarization | 无 |
| Windows Authenticode | 无 |
| 生产 Updater 公私钥配置 | 密钥对存在（`2705CA64B67A87D7`），但**策略 A 明确不启用**——OS 层无签名会让更新后被 Gatekeeper 拦下 |
| 真实安装升级 | macOS / Linux DEB PASS；**Windows NOT_RUN** |
| 签名验证 | 无法验证不存在的签名 |
| 正式发布渠道 | 未启用 |

**不得生成或泄露生产签名密钥，不得用临时测试签名替代正式签名，
不得未经授权自动发布。** 三条都未触碰。

`unsigned-qa` 模式当前**产不出安装包**：`release.yml` 无条件传
`TAURI_SIGNING_PRIVATE_KEY`，而 `judgeRelease` 在 unsigned + 有密钥时报错。
这是发布链路的已知限制，本轮未改（改它属于发布策略变更，需要单独授权）。

---

## 本轮真正的变化

| 项 | 变化 |
| --- | --- |
| `WINDOWS_INSTALL_UPGRADE` | 从「适配器不存在」到「适配器已实现，缺环境」 |
| 用户备份 | 从「没有入口」到「有入口、可验证、WAL 一致、0600」 |
| 用户恢复 | 仍是 NOT_RUN（产品内无入口） |
| 重连设置 | 从「GUI 生产者不存在」到「四步都有代码与测试」 |
| `e2e-09` 的 100 轮 | 从「测了没做的事」到「真的做了 100 轮」 |
| `RC19` 的矛盾 | 已更正为 PARTIAL 并保留历史 |

**没有一项从 NOT_RUN 变成 PASS 是靠改文档。** 每一项的变化都对应可重跑的证据。

---

## 交付物（DDQ20 要求五份）

| 交付物 | 位置 |
| --- | --- |
| 可信 RC Readiness Report | `32-rc-readiness-report.md`（本轮已更正 RC19 矛盾）+ 本文件 |
| 实际试用构建记录 | `51-ddq17-seven-day-trial-package.md` §1、§7（模板；发放时填写） |
| 用户反馈缺陷清单 | `53-ddq19-trial-defect-and-freeze.md`（分级与流程；试用后填写） |
| 剩余外部依赖表 | 本文件第 6、10 项 |
| 正式发行前检查清单 | 本文件第 10 项 |

**用户尚未完成七天使用，所以本阶段只能交付准备工作。** 没有生成使用记录，
没有宣布七天通过。

---

## 结论

```
CORE_FEATURE_IMPLEMENTATION  = PASS
INTERNAL_QA_READY            = YES
NATIVE_GUI_ACCEPTANCE        = PARTIAL
HEADLESS_SSH_STABILITY       = PASS
GUI_RESOURCE_STABILITY       = PASS
WINDOWS_INSTALL_UPGRADE      = NOT_RUN   （阻塞公开发行）
MANUAL_KEYBOARD_ACCEPTANCE   = NOT_RUN   （阻塞 CORE_DAILY_DRIVER_READY）
MANUAL_7DAY_ACCEPTANCE       = NOT_RUN   （阻塞 CORE_DAILY_DRIVER_READY）
CORE_DAILY_DRIVER_READY      = NO
SIGNED_PUBLIC_RELEASE_READY  = NO / BLOCKED_EXTERNAL
```

内部试用可以开始。公开发行与「日用就绪」都还不能判定，各自卡在不同的、
都需要用户侧条件的事项上。
