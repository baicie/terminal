# RC Readiness Report — Core Daily Driver

基线 `main = 393ba6de7996b88f296f72f97932b7a35788363b`（PR #149 合并后）。
本轮执行 RC01–RC24，分四个 PR 边界。

---

## 一、判定分列（不合并成一个状态）

任务书要求区分「核心功能」「真实 PTY/SSH/SFTP」「Credential Safety」「三平台 GUI」
「资源稳定性」「安装升级」「七天真人日用」「正式签名发布」。前七项是内部 QA 与个人
日用的证据，第八项是公开发布——**它们的结论不同，混在一起会掩盖缺的那部分**。

| 面 | 判定 | 依据 |
| --- | --- | --- |
| 核心功能实现 | **PASS** | 前端 332 文件 / 3046 项、Rust 460 项、脚本 920 项 |
| Credential Safety | **PASS**（5 个 P0/P1 已修） | RC01–RC06，见 §二 |
| SFTP 网络故障 | **PASS**（一处归因纠正） | RC07–RC12，见 §三 |
| 终端运行时 | **PARTIAL** | RC13/RC14 定论，RC15–RC18 见 §四 |
| 三平台 GUI | **PASS（CI）** | macOS 7m46s / Linux 12m22s / Windows 19m32s，全 success |
| 资源稳定性 | **PARTIAL** | 进程级 RSS/FD 曲线已有两次 100 轮实测（本机 + CI，均 `NO_LEAK_DETECTED`），见 F14/F17；**缺真实 GUI 长时运行**（WebView 侧的内存与 DOM 增长不在进程级曲线里） |
| 安装升级 | **PARTIAL** | macOS/Linux 已验证，Windows NSIS `BLOCKED_EXTERNAL` |
| 七天真人日用 | **NOT_RUN** | 必须由用户完成 |
| 正式签名发布 | **BLOCKED_EXTERNAL** | 无 Apple/Windows 签名与生产 Updater Key |

```
CORE_DAILY_DRIVER_READY   = 未达成（缺七天真人日用）
INTERNAL_QA_READY         = PASS
SIGNED_PUBLIC_RELEASE     = BLOCKED_EXTERNAL
```

---

## 二、Credential Safety（RC01–RC06）

五个真实缺陷，全部先红后绿并有变异验证：

| ID | 缺陷 | 严重度 | 证据 |
| --- | --- | --- | --- |
| RC01 | 重复 Host ID 的创建**删掉原主机的密文** | **P0** | 真实 SQLite：`secretStillReadable: undefined`、`vaultAfter: {}` |
| RC02 | create/delete 不共享 update 的写锁；两种交错都丢密文 | **P0** | `vaultKeys: []` 而行存活；`expected undefined to be 'NEW'` |
| RC03 | SSH Key 有同形缺陷，且 create/update/delete **三个路径全无锁** | **P0** | `privateKeyStillReadable: undefined` |
| RC04 | 损坏引用被折叠成「从未保存」→ update 覆盖 version 1、getSecret 返回空材料 | P1 | promise 静默 resolve；`{}` 而非拒绝 |
| RC05 | `key → password` 后旧私钥留在新版本 | P1 | `{password, privateKey}` 而非 `{password}` |

RC06 崩溃矩阵：真实 SIGKILL 打断产品的 `createHost`/`updateHost`，4/4 通过。
写入顺序（先 vault 后行）保证了崩溃只可能留下**孤儿密文**，不可能留下**不可恢复的行**。

### 一处诚实标注

`discardFailedCreate` 的 `ownsNoRow` 守卫在 RC02 的锁下**不可达**——去掉它 RC02 与
RC06 都不变红。已在源码注释写明它是防御性的，以及它在什么条件下才变成真的。

---

## 三、SFTP 网络故障（RC07–RC12）

**RC07 纠正了 #149 的归因。** #149 把「cut-upload 断流后 30/60/180/300 秒无 verdict、
一次挂起 77 分钟」记为 `russh-sftp` 写路径的 `NOT_PROVEN` 风险。核对后：

- 挂起的是**测试夹具** `seed_remote` 的裸 `session.create().write_all()`，无超时；
- 产品的 `staged_upload` 对**每一处**远端 I/O 都套了 `bounded()`（20 秒）；
- 变异验证：去掉 `bounded` → 挂起超 90 秒；有它 → 0.28 秒返回。

| ID | 结论 |
| --- | --- |
| RC08 | 预算施在**单次往返**（64 KiB chunk），不是整文件——慢网大文件不误杀 |
| RC09 | 超时后不再发写入、目标不变、staging 不残留（变异：加重试 → `saw 2 attempts`） |
| RC10 | 原文件保护的既有覆盖已充分（写入/flush/close/rename/断流/permission denied） |
| RC11 | 20 轮断流+恢复，staging 与目标不累积（变异：漏删 staging → 红） |
| RC12 | **下载身份缺本地路径**——两个下载写同一本地文件互不可见，都可报 `verified` |

---

## 四、终端运行时（RC13–RC18）

| ID | 判定 | 说明 |
| --- | --- | --- |
| RC13 | **VERIFIED** | 1440px 的 +224 异常**已消失**：`896 = 1440−46−182−300−16` |
| RC14 | PARTIAL | 100 次 resize 有界、双 Pane 各自 fit、dispose 隔离；共享节流的变异是行为等价，见下 |
| RC15 | **VERIFIED** | 重试预算实现完整且有测试；**服务器侧计数已补上**：凭证被拒时跳板/目标 sshd 的 `Failed publickey` 记到 **1 次**（不是 5 次），证明 `authentication_rejected` 是终态、没有消耗重试预算。变异（把它从 `NON_RETRYABLE_KINDS` 移除）后同一场景记到 **4 次**拒绝，检查确实会长红 |
| RC16 | **PARTIAL → 目标腿已补（DDQ09/DDQ10）** | 跳板/目标的认证拒绝与 host-key 不符各有真实用例断言 `hop`（6 个，CI 阻塞）。断连矩阵此前只有跳板腿（F12）——因为 `PermitOpen` 只放行**真实 target 端口**，target proxy 从未承载流量。**DDQ09 改了拓扑**：专用 bastion 只放行 proxy 端口，形成 `product → bastion → proxy → target`，`healthy` 场景实测 proxy 双向承载 2554/2786 B。**DDQ10 在此之上注入四种形状**：TCP 拒绝、握手期 RST、认证期 RST、通道打开失败，全部 PASS 且每场景 `accepted=1`。两处实测推翻了我的初版：「已连接后中断」与「Shell 输出中中断」在本 Rust 测试里结构上做不到（`connect_via_jump` 返回后测试 drop handle，之后再无流量，65536 与 3000 两档阈值都是 `cut=0`），归入 DDQ12 |
| RC17 | **VERIFIED** | Rust 侧 10 MiB 背压 PASS；**真实 WebView 已补上**：`e2e-08` 在 macOS GUI E2E（阻塞门禁）里灌入 10.99 MB（103 字符 × 100k 行），缓冲区 43→10043 行（恰为 43 + scrollback 10000），停止后输入仍可用。变异把 scrollback 提到 100000 后在有界断言变红（21009 > 12000）。**PR #173 修了一个真实的假绿**：macOS 上它长期 `NOT_RUN`（`tabs: 0`），根因是 harness 的 600 ms 固定等待短于产品 2 s 的 startup fallback；修复后 CI 实测 `PASS`（35 → 10035 行）。未覆盖 Windows 与并发操作穿插 |
| RC18 | **VERIFIED（macOS + Linux + Windows，各 100 轮）** | `e2e-09` 在真实 WebView 里跑 100 轮，每轮从**进程外部**采样。**PR #173 修了一个更严重的假绿**：原实现先 `filter(v => v !== null)` 再判曲线，而 `resource-curve.mjs` 本来拒收带洞序列——守卫被调用方绕开，且 filter 销毁了时间索引（100 轮里只读到 12 次的 RSS 变成 12 元素数组，而 `minimumSamples` 正是 12）。新增 `resource-series.mjs`：序列按 `expectedSamples` 铺开、洞保留为 null，完整性先判，不足记 `INSUFFICIENT_DATA`。CI 实测 macOS 与 Linux 各 `100 of 100 rounds`、三指标各 100 个有效样本。CPU 已纳入（累计值，非利用率）；证据写 `processScope=MAIN_PROCESS`。Windows 采样已实现（DDQ05，PR #177）：`Get-CimInstance` 身份核对 + 一次 PowerShell 调用拿全指标 + 硬时限，`handleCount` 与 `openFds` 分开记；受控进程 6/6 证明采样器看得见内存/句柄/线程的真实变化。**Windows 已在真实 runner 上跑通**（run `46124241301`，PR #177）：`100 of 100 rounds`、`handleCount` 100 个有效样本、RSS 46.4 → 45.8 MB、`NO_LEAK_DETECTED`。三平台现均已实测（DDQ07 归档，见 `44-ddq07-linux-curve-archive.md`：Linux 100/100 轮、每指标 100 个有效样本、最长连续缺失 0、floor 涨幅 0.04% 远低于 20% 阈值）。**进程身份此前无法回答**（证据只在不变化时才写字段），现已无条件记录 `sameProcess` 并纳入判定——不同进程的样本拼出的曲线判 `INSUFFICIENT_DATA`。分阶段 soak 已补（DDQ08，PR #181）：五个 Phase（本地终端 / 面板 / SFTP dock / Snippet dock / Inspector）默认预算共 80 轮全部完成，`PASS`。每 Phase 先一轮探测可达性，控件不在记 `UNREACHABLE` 而不是 FAIL。**逐 Phase 轮数不足以做曲线判读**（D/E 各 10 轮低于 12 的门槛），记录的是起止差值；SSH 会话与真实 SFTP 传输未纳入（`DDQ08_ROUNDS` 可放大，但默认预算跑不进 PR）|

RC14 有一条要说清楚：我想用「节流状态模块级共享」模拟双 Pane 干扰，**四次都没能让
变异变红**，最后查明它是**行为等价**的——`requestFit` 在节流窗口内会 `setTimeout`，
只延迟不丢弃，最多晚 32ms。这不是可捕捉的缺陷。用例保留为冒烟测试并写明限制。

RC15–RC18 在早期轮次里都因为「需要真实 GUI 会话或双跳 fixture、而本轮不启动应用窗口」
记为 NOT_RUN。**这四项后来全部闭合**，靠的是三类不同的环境而不是启动更多窗口：
允许密码认证的隔离 fixture（RC15 的服务端计数）、既有 sshd fixture 的双跳场景
（RC16 归因）、以及 macOS GUI E2E 的阻塞门禁（RC17/RC18）。

RC16 的断连矩阵**曾经**以「目标腿结构上测不到」为由留在 PARTIAL。那句话当时是对的
观察、错误的结论：目标腿不是测不了，是 fixture 的 `PermitOpen` 指着真实 target 端口，
proxy 从未在路径上。DDQ09 改了拓扑（专用 bastion 只放行 proxy 端口），DDQ10 在其上
注入了四种形状。**现在只剩两种没法在这个 Rust 测试里做**——「已连接后中断」与
「Shell 输出中中断」，因为它们需要会话保持打开并读写，归 DDQ12。

### 两个 GUI job 在 PR #171 上暴露的失败，都不是产品缺陷

`Windows GUI E2E (informational)` 在 `ca46782` 上失败，报了两条。两条都读完了证据
与截图才下结论，结论是**都不指向产品**：

**e2e-09 —— 我把平台判断放在了 pid 查找之后。** `findAppPid` 在 Windows 上走 `wmic`，
这个 runner 没有它，返回 `null`，于是测试抛「could not find the app process」——
一个**平台能力缺口被报成了 harness 缺陷**，而那个 job 本来就不可能产出采样。
`sampleProcess` 早就对 Windows 返回 `null` 而不是零，判断是对的，只是顺序错了。
修复：`canSample(platform)` 先问，且加了测试钉住两个回答必须一致。

**e2e-08 —— 固定行数是错的量，而且证据瞒报了自己。** 同一个 spec 在 `#170` 上
63.9 秒通过、在 `#171` 上 121 秒超时。截图显示超时那一刻 PowerShell 正在打印
**第 215522/300000 行**，输出一直在推进——不是卡死，是这轮 runner 较慢，而 300k 行
是**按行计费**的工作量，PowerShell 的每次迭代开销决定了天花板。

更糟的是证据文件：`linesAfter` 记的是 **674**，而屏幕上是 215522。因为那个数只在
第一个 `waitUntil`（等缓冲区增长）里写，一旦过了阈值就停止采样，之后再没更新过。
一份说「缓冲区几乎没动」的证据，实际缓冲区已经涨到 scrollback 上限——**产物瞒报
了自己**，这正是证据绝不能做的一件事。

修复两处：负载改按**字节**表述（103 字符宽 × 100k 行 = 10.99 MB，仍超过 1 MiB 暂停
水位、仍超出 scrollback 十倍，但迭代数是原来的三分之一）；等待提示符的轮询里同时
采样缓冲长度，让超时路径上的 `linesAfter` 也是真的。

---

## 五、产品级交付（RC19–RC24）

### RC19 — UX 问题清单：**PARTIAL**（原记 NOT_RUN，与 §六 矛盾，已更正）

> **DDQ20 修正记录（2026-11-29）。** 本节原先写 `NOT_RUN`，而同一文件 §六 的表写
> 「RC19 真实截图 = 已完成」。两处在同一份报告里互相矛盾，读者无法判断哪个是真的。
>
> 实际覆盖：**截图已采集，清单未产出**。所以是 PARTIAL —— 「截图 = 已完成」这句话
> 成立，「UX 问题清单 = 已完成」不成立，而本节标题问的是后者。
>
> 历史文字保留在下面，不做删除：它记录了当时为什么没有清单。

需要真实截图（首次启动、快速连接、搜索、Tab/Split、错误恢复、SFTP、Vault、Snippet、
Command Palette、Settings，三尺寸 × 双主题 × 双语）。**不启动 GUI 就无法采集**。

不列「我认为可能有问题的地方」——那是猜测，不是清单。

**现在的状态**：截图已由 GUI E2E 产出并归档（`e2e/gui/artifacts/`）。
**仍然没有一份「逐项看截图、列出问题」的清单** —— 那件事没有被任何自动化替代，
也还没有人做。DDQ16 逐项审的产品面（快速连接、Host 搜索、Tab/Split、SSH 失败、
SFTP、Snippet、设置生效、窗口恢复、焦点）见
`50-ddq13-ddq15-ddq16-data-and-ux.md`，那份是按代码与测试审的，不是看截图审的。

### RC20 — 键盘与输入法：NOT_RUN（人工清单见下）

| 类别 | 自动化能做的 | 需真人 |
| --- | --- | --- |
| Ctrl+C / Ctrl+F / Readline / Tab | WebDriver 可驱动 | — |
| Vim / tmux | 可驱动，但价值在于真实按键节奏 | 建议真人 |
| 中文 IME / dead key / 物理键盘重叠 | **不能** | 必须真人 |
| 系统剪贴板 | 部分 | 建议真人 |

#149 已记录 WebKit WebDriver 的 Tab 行为限制，不再用程序化 focus 冒充真实键盘。

### RC21 — Windows 安装升级：`BLOCKED_EXTERNAL`

沿用 `docs/phase9-5/release-blockers.md` 的结论：隔离预检 PARTIAL（已 fail-closed），
A→B 升级 **NOT_RUN**，需一次性 profile 或 VM。**Windows Tauri build 成功不等于安装
升级成功**，两者不互相替代。

### RC22 — GUI CI 覆盖与效率

#149 之后（run `45327535685`，全 success）：

| 平台 | 耗时 | 性质 |
| --- | --- | --- |
| macOS | **7m46s** | 强制门禁 |
| Linux | **12m22s** | informational |
| Windows | **19m32s** | informational |

`t09`、`t11`、`r04` 三个 spec 已纳入官方报告（`gui-e2e-report.mjs` 会读它们的
`extra.gaps`/`notRunCount`；RC04 的散文写法曾被判 `FAIL` 并已修正）。

**不擅自把 Windows/Linux informational 改成强制门禁**。若需要，应单独提 ADR。

### RC23 — 证据与隐私

| 项 | 状态 |
| --- | --- |
| 新证据持续脱敏 | **PASS**（`redact`/`redactDeep` 覆盖 notes/terminal/command/extra；三条路径规则实测有效） |
| 当前 manifest 的 Source SHA | **FAIL —— 六份证据指纹过期** |
| 历史六个文件含本机标识 | PARTIAL（已被取代，未改写历史） |

**指纹过期是本轮源码改动的必然结果**，不是缺陷：`FINGERPRINT_PATHS` 包含
`packages/frontend/src` 与 `src-tauri/src`，而 RC01–RC12 都在这两个目录里。
按仓库规则，**不得修改旧 manifest 让它变绿**，必须用
`.github/workflows/real-machine-matrix.yml` 在当前 HEAD 重采。

```
EVIDENCE_FINGERPRINT_CURRENT = NO   （需重采，见 §六）
```

### RC24 — 本文件

---

## 六、未完成项与需要的条件

| 项 | 需要什么 | 现状 |
| --- | --- | --- |
| 六份验收证据重采 | `real-machine-matrix` 工作流在当前 HEAD 跑一次，提交产物 | 已完成 |
| RC15 服务端重试计数 | 允许密码认证的隔离 fixture + sshd 日志解析 | **已完成**（跳板 `Failed publickey` 计数 1 次） |
| RC16 断连矩阵 | 两个隔离 sshd + 可控断连 | **跳板腿 PASS（F12）；目标腿 PASS（DDQ09/10，四种形状）**。剩「已连接后中断」与「Shell 输出中中断」需保持会话打开，归 DDQ12 |
| RC17 真实 WebView 大输出 | 启动 GUI | **已完成**（macOS + Linux 阻塞/信息门禁） |
| RC18 100 轮资源曲线 | 启动 GUI 并长时间运行 | **已完成**，含完整性门槛（macOS + Linux，进程外采样） |
| RC19 真实截图 | 启动 GUI | **截图已完成；UX 问题清单未产出**（见 §五，原表与 §五 矛盾已更正） |
| RC20 真人键盘 | 用户本人 | 未执行 |
| RC21 Windows NSIS | 一次性 profile 或 VM | BLOCKED_EXTERNAL |
| 七天真人日用 | 用户本人 | 未执行（唯一的 `CORE_DAILY_DRIVER_READY` 阻断） |
| 正式签名发布 | Apple Developer ID、Windows Authenticode、生产 Updater Key | BLOCKED_EXTERNAL |

---

## 七、回滚

逐提交 `git revert` 即可。本轮**没有**数据库 schema 变更、没有迁移、没有凭据格式
变更。新增的 `localPath` 是可选字段，旧证据与旧数据不受影响。

---

# F01–F24 收口轮（2026-11-25）

任务书：Terminal Next — Final Runtime Reliability & Daily Driver RC。
本节是对上面那份报告的**增量更新**，不是另一份报告；上面各节仍然有效，冲突时以本节
的实测数字为准。

## 八、本轮找到并修掉的真实缺陷

四个，全部由真实运行暴露，没有一个来自阅读代码。

| # | 缺陷 | 后果 | 如何发现 |
| --- | --- | --- | --- |
| 1 | 自动重试阶梯耗尽后只写 `error: lastError` | 双跳连接用尽重试预算后只显示「authentication rejected」，用户不知是跳板还是目标的账号 | 先红测试；`terminal-session-manager-reconnect.ts` |
| 2 | `enforce_authentication_deadline` 把所有内层错误转成 `AuthenticationTransportFailed` | **跳板拒绝被重试 6 次**，且前端永远收不到 `bastion-auth-rejected` | 真实双跳 smoke 实测 |
| 3 | `SessionManager::shutdown` 持 `lifecycle` 锁跨调 `close_all()`，同一把不可重入的 tokio Mutex | 清理永不完成 → 进程在 `finalized` 之后挂满 210 秒 | 真实场景退出时超时 |
| 4 | 退出路径靠 `app.exit()` 的请求「复活」 | 清理 0.4 ms 完成，进程仍不退出：`prevent_exit` 取消的请求不会被重放 | 加 trace 定位 |

**缺陷 3 与 4 是同一个症状的两个层次**：先修掉自锁，仍然卡住，才发现退出请求本身丢了。
两次都记在提交里，没有把第一次的错误结论当成结论。

### 「绿了但核不了」的四种形态

F12 这条判定的四轮，每一轮的绿都是**真的**绿在那一步能证明的事情上，但都不足以
支撑「三场景在 CI 上跑过并归因正确」这句话。四种形态值得单列，因为它们由同一份
心智模型产生，而每一种单独看都像通过：

| 形态 | 表现 | 为什么读起来像通过 | 怎么发现的 |
| --- | --- | --- | --- |
| 失败不设退出码 | 三场景全 FAIL，job success | verdict 打印在日志里，job 状态是绿的 | 更新 RC 判定时去核对日志 |
| 前置条件缺失 | 三场景死于 `gobject-sys`，与产品无关 | 退出码修好后**如实报红**，但红的原因不是产品 | 第二次运行仍红，读 cargo 输出 |
| 结果不可核对 | 真绿，但报告从不写盘、通过场景不打日志 | 退出码为 0 且确实跑了 | 想从 artifact 里取矩阵结果，发现文件不存在 |
| 产物自己少报 | 报告列出 10 条，实际跑了 12 条 | artifact 存在、内容合法、`verdict: PASS` | 把报告里的条数与日志的 `12 passed` 对了一遍 |

前两种会在某个时刻变红，后两种永远是绿的。第三种是「没有产物」，第四种更微妙：
**产物有了，但它安静地不完整**——而且丢的偏偏是会打印的那两条，也就是故障注入
用例本身。判据因此不是「有没有这一步」，也不只是「产物在不在」，而是
**「产物里的数字与运行日志对得上吗」**。

### 还有第五种：从未执行

F14 的 100 轮 soak 从一开始就有一份 `ssh-soak.yml`，语法合法、`actionlint` 通过、
读起来完全正常——而它**从来没有被派发过一次**。第一次派发（run `45826816593`）在
`pnpm/action-setup` 就失败：文件写死 `10.18.3`，`package.json` 声明
`packageManager: pnpm@10.34.3`，action 遇到两个版本直接拒绝。

它不属于上面任何一种，因为它连「绿」都没有过：一个从未运行的东西既不会变红，也不会
产出空产物，它只是**一直在那里，看起来像覆盖**。静态检查能验的只有语法和形状，
「这个 workflow 跑起来会怎样」只能靠真跑一次回答。

判据补一条：**新增或修改的 workflow，在说它保护了什么之前，先派发一次。**

## 九、本轮补上的证据层级

| 面 | 之前 | 现在 |
| --- | --- | --- |
| 真实双跳用例 | 8 条，**不在 CI** | **11 条，进 CI 且阻塞合并**（`real-ssh-jump` job） |
| 多机身份隔离 | `NOT_RUN`（`PermitOpen` 只允许一个目标，问题不可达） | 四机矩阵通过：同跳板两目标、两跳板同目标、跨跳板密钥被拒 |
| 连接链路时间预算 | 无断言 | 6 阶段共享一个预算；变异去掉钳位 → 红 |
| 资源回收 | 单点 | 12 轮连接/断连后产品自身资源视图回到零 |
| 真实 PTY 生命周期 | 分段 | 一轮完整：输出→输入→resize→EOF→回收，nonce 匹配 |
| 混合会话隔离 | 无 | 邻居仍注册且可用；一条会话的清理不碰别人的 channel |
| 失败诊断一致性 | 无 | 面板/分类器/连接日志三方逐字段一致（5 种情形 + vault） |
| 终端失败写日志 | **从未写入** | 首连终态与阶梯耗尽各一次，日志不含任何凭据（canary） |
| GUI 失败诊断 | **无任何用例** | 新增 `e2e-07`（见下） |

## 十、判定

三项分开给，不合并：

```
INTERNAL_QA_READY          = YES
CORE_DAILY_DRIVER_READY    = NO   （七天真人日用未执行）
SIGNED_PUBLIC_RELEASE_READY = NO  （签名/公证/updater 密钥 BLOCKED_EXTERNAL）
```

`INTERNAL_QA_READY=YES` 的依据是第九节那批门禁：内部能够证明的都证明了，证明不了的
都列为 NOT_RUN 而不是猜成 PASS。它**不**表示产品可以发布，也不表示已经好用。

`CORE_DAILY_DRIVER_READY` 保持 NO 的唯一原因是任务书本身规定的「七天真人日用」——
那需要用户本人，任何脚本都不能代替。

## 十一、仍未完成（如实列出）

| 项 | 状态 | 需要什么 |
| --- | --- | --- |
| `e2e-07` GUI 失败诊断 | **PASS（macOS + Linux）** | 四轮才通过。前三轮的失败都是真结论：两轮是用例写错（没进 Hosts 路由；等「页面里有错误字样」，1.6 秒被主机列表本身满足），第三轮对上了产品——连接被拒被说成「无法验证 SSH 主机密钥」，且内部调用栈直出。`9f9e3bd` 上 macOS（阻塞）与 Linux 两条 case 全 ✓、`notRunCount: 0`。**这一行是矩阵里唯一达到 `NATIVE_GUI_VERIFIED` 的** |
| F12 断连注入 | **PASS（bastion 腿，三场景；CI 已可核对）** | 逐场景驱动（`an_injected_fault_names_its_own_leg_and_no_more`）断言**归因**而不只是「失败了」。**这条判定花了四轮**，每轮都是真结论：① run 45758649504 三场景全失败而 job 报绿——`finish('FAIL')` 不设退出码（`#164` 修）；② 同一轮三场景死于 `gobject-sys`，根因是 job 从未装 Tauri 系统库（`#164` 修）；③ run 45786015950 真绿了，但**从任何产物都核不了**：`ci.yml` 从未设 `SSH_JUMP_E2E_REPORT`，报告从不写盘，upload 自加入起一直空转；通过场景在日志里也静默（`#165` 修，`if-no-files-found` 改 `error`）；④ 报告接上后，第一份 artifact 自己暴露了它只列 10 条而实际跑了 12 条——`--nocapture` 把测试自己的 stderr 插进 `test <name> ... ` 之后，`ok` 被挤到下一行，正则漏掉，且漏的恰是故障注入用例本身（`#165` 修）。**现在可核对**：run 45790480314 的 artifact 里 `verdict: PASS`、12 条用例、三场景 `cut` 分别为 0/0/1。**原先只覆盖 bastion 腿**——跳板连接不直连目标，`PermitOpen` 只放行目标真实端口，目标腿无法整形。**DDQ09 改了拓扑**（专用 bastion 只放行 target-leg proxy 的端口），**DDQ10 在目标腿注入四种形状**并全部 PASS；两种需要保持会话打开的形状归 DDQ12 |
| F13 自定义策略真实执行 | **PASS（真实 sshd，服务器侧计数）** | `terminalSessionManager` 是 `new TerminalSessionManager()`，从不传参，所以自定义策略到不了后端。现在：设置里可存 `reconnectBaseDelayMs`/`reconnectMaxAttempts`，启动时 `applyReconnectSettings` 应用到单例，管理器新增 `reconnectPolicy()`/`setReconnectPolicy()`（策略持有在 `terminal-reconnect-policy-holder`）。**证据来自服务器而不是客户端**：`run-terminal-smoke.mjs --reconnect-attempts N` 经 Rust 命令注入，`TUNNEL_OPEN_FAILED` 场景读跳板 sshd 的 `Connection from` 行计数。实测 `maxAttempts` 1/2/3 → 拨号 3/4/5（`maxAttempts + 2`：初始 1 次 + 阶梯 N 次 + 隧道路径重建跳板 1 次），`baseDelayMs` 100→2000 使整轮 865→6885 ms 而拨号数不变。**反证**：去掉注入接线后同一命令记录到 7 次拨号（默认 5），证明链路真的是新增的。**未覆盖**：Windows 与 GUI 内的手动改设置（只测了启动应用） |
| F14 100 轮 soak | **PASS（本机 + CI 各 100 轮）** | 本机：RSS 15.63→15.96 MB、FD 恒 9、`NO_LEAK_DETECTED`。**CI 上第一次真跑**（run `45827098364`，macOS runner，100/100 轮）：RSS 23,232,512→23,543,808 B（21.16→22.45 MiB，终值即峰值）、FD 恒 12、`NO_LEAK_DETECTED`。两次的绝对值不同是因为平台与构建不同，判据是**形状**不是绝对数。与 F12 共用同一 artifact：`verdict: PASS`、12 条用例、三场景 `cut` 0/0/1。12 轮的快速回归仍在每个 PR 上跑。**发现并修掉一个 workflow 缺陷**：该 workflow 从未派发过，首次派发死在写死的 pnpm `10.18.3`（与 `packageManager: 10.34.3` 冲突），见第 8 节「第五种形态」 |
| F17 RSS/FD 曲线 | **PASS（Unix，采集+判读）** | `session::process_metrics` 真实测量（macOS `proc_pidinfo`、Linux `/proc/self`），soak 每轮采样，判读是纯函数 `scripts/ssh-soak-curve.mjs`（13 项测试）。**Windows 返回 `None` 而非 0**——0 会进曲线并伪装成完美平坦。判读规则被测试改过一次：只看相对比例会漏掉大基线上的真实泄漏（2 GiB 涨 156 MiB = 7.6%），已加持续性判据 |
| Windows 三平台故障矩阵 | **NOT_RUN** | 一次性 profile 或 VM |
| 七天真人日用 | **NOT_RUN** | 用户本人 |

**合并前独立审查推翻的分类（已修）**：`map_session_error` 把 `AuthenticationRejected`
与 `HostKeyRejected` 压成 `ConnectionFailed`，而 F22 的分类器对未识别的
`connection_failed` 兜底成「服务器没应答」——跳板拒凭据、跳板密钥不符、隧道后非 SSH
服务三种情况都会错报成机器没响应。已把「服务器做出的决定」排在传输症状之前，兜底
改为更弱的「握手失败」。详见 `36-ssh-runtime-acceptance-matrix.md`。

## 十二、人工验收清单（按优先级）

1. 打开应用，连一台不可达的主机 → 面板必须说出原因，不能是空白终端。
2. 配一条双跳，把跳板密码改错 → 必须说「跳板」，不是「目标」，且**只试一次**。
3. 同一场景把目标密码改错 → 必须说「目标」，且只试一次。
4. 连上后拔网线 / 关 Wi-Fi，等 30 秒再恢复 → 会话自行恢复，或给出可读的原因。
5. 断开一个会话，确认另一个仍在收发数据。
6. 看 Logs 视图：失败的连接应有记录，且记录里没有任何密码或私钥。

## 十三、外部条件清单

- Apple Developer ID 与 notarization
- Windows Authenticode
- 生产 Updater 签名密钥
- 一台 Windows 机器（或 VM）用于 NSIS 升级 E2E
- 七天真实使用数据

## 十四、结论

主动功能研发到此收敛。剩下的事项都需要真实用户或外部条件，继续加功能只会增加未被
验证的面积。**建议进入真实使用。**
