# RC Readiness — 验收矩阵与准入判定

> **当前权威判定在文末由 `readiness-matrix.json` 生成的表里。**
> 本标题以下的正文是历史调查稿，保留用于追溯，其中较早的 PASS / NOT_RUN
> 和旧基线 `2494c9a9` 都已过期，不得作为当前准入结论。

**历史基线：`main = 2494c9a9`（PR #194 合并）。**

本文件的每一条都在区分**实现**与**验收**。TASK 10.1 明确要求不得把
IMPLEMENTED 等同于验收完成；这张表就是为了让那种混淆无法发生。

层级定义：

| 层 | 含义 |
| --- | --- |
| IMPLEMENTED | 代码存在 |
| UNIT_VERIFIED | 单元测试覆盖其行为，且做过变异验证 |
| INTEGRATION_VERIFIED | 跨模块/真实 SQLite/真实进程的集成测试 |
| REAL_GUI_VERIFIED | 真实构建的 Tauri WebView 里由 WebDriver 驱动 |
| REAL_ENVIRONMENT_VERIFIED | 真实 sshd / 真实安装包 / 真实 runner |
| PARTIAL | 有真实证据，但覆盖范围有明确缺口 |
| NOT_RUN | 没有执行过 |
| FAIL | 执行过且失败 |

---

## 一、本轮修复的三件事（先写结论）

| 问题 | 状态 | 证据 |
| --- | --- | --- |
| 三平台 evidence matrix 全红 | 根因定位 + 已修 | A/B 实验见 §二 |
| 复用门禁空转（只查前端不查 Rust） | 已修 | `run-terminal-smoke.test.mjs` 新增 1 项 + 变异 |
| 生产产物只有源码扫描 | 已补真实产物的负向验证 | `production-binary-safety.test.mjs` 4 项，真实二进制 |

---

## 二、TASK 01 — Real-machine matrix 失败的根因

### 2.1 A/B 实验（本机真实构建，不是推断）

| 构建 | 命令 | 结果 |
| --- | --- | --- |
| A（修复前 workflow） | `VITE_TERMINAL_SMOKE_BUILD=1 pnpm tauri build --debug --no-bundle` | ❌ 停在 `main.tsx evaluated`，210 s 超时 |
| B（加 feature，正确语法） | `… --no-bundle -- --features smoke-probe` | ✅ `ok:true`, `roundsCompleted:10`, `resourcesRecovered:true` |

A 与 B 的唯一差异就是 `-- --features smoke-probe`，其余完全相同。

### 2.2 三个独立缺陷

1. **DDQ14 的门控没人跟进**：20 个测试命令移进 `smoke-probe` feature，而
   **没有任何构建调用点被更新**。前端仍以 `VITE_TERMINAL_SMOKE_BUILD=1`
   构建，于是它去调不存在的命令，bootstrap 卡在 `main.tsx evaluated`。
2. **`--features` 位置错误**：写在 `--` **之前**，而 `tauri build` 自己没有这个
   参数，`--` 之前的参数不会传给 cargo。**我第一版修法就是这样，于是又失败
   了一次**——这个错误值得单独记：以为加了 feature，实际没加，症状完全相同。
3. **写下来的命令也是错的**：`build-verification-evidence.mjs` 的注释里记录的
   就是第 2 条的形式，于是唯一被文档化的命令也无法复现正确构建。

### 2.3 复用门禁是空转的

`assertSmokeInstrumentedBinary` 只检查二进制里的 `*.js` chunk 名，
**不看 Rust 命令**。因此它在每一个半成品构建上都通过——一个本该抓住
「前端有、命令无」的门禁，在那个形态上显示绿灯。

实测对照（本机真实产物）：

| 二进制 | `terminal_smoke_config` 出现次数 |
| --- | --- |
| smoke debug（`--features smoke-probe`） | **1** |
| production release（无 feature） | **0** |

现在两侧都检查。

---

## 三、TASK 02 — 构建契约

`scripts/build-contract.mjs` 是唯一配置来源，`pnpm build:tauri` 是唯一入口。

| 模式 | 前端 env | Rust features | 可进发布 |
| --- | --- | --- | --- |
| `production` | （无） | `custom-protocol` | ✅ |
| `smoke-evidence` | `VITE_TERMINAL_SMOKE_BUILD=1` | `smoke-probe,custom-protocol` | ❌ |
| `gui-e2e` | `VITE_TERMINAL_GUI_E2E=1` | `gui-e2e,custom-protocol` | ❌ |

三条设计决定，各自对应一个已经发生过的故障：

- **`--features` 恒在 `--` 之后** —— 对应 §2.2 第 2 条
- **`custom-protocol` 显式传入** —— 不依赖 tauri 默认值。缺它时二进制指向
  `devUrl`、不执行前端，症状与缺探针**完全相同**（这是源码注释里早已记录的
  另一条历史）
- **禁止的 env 变量是删除而非不设置** —— 开发者 shell 里残留的
  `VITE_TERMINAL_GUI_E2E=1` 会通过 `{...base}` 漏进生产构建

### 3.1 变异验证

| 变异 | 结果 |
| --- | --- |
| `--features` 移到 `--` 之前 | 1 红 |
| 删掉 smoke 模式的 `smoke-probe` | 1 红 |

### 3.2 已完成：manifest 与 preflight（PR #199）

**manifest**（`scripts/build-manifest.mjs`）在构建成功后写
`target/<profile>/build-manifest.json`，每个字段都来自**读回**而不是请求：

| 来源 | 字段 |
| --- | --- |
| 文件系统 | `distHash`（按相对路径排序后哈希）、`binarySha256`、字节数 |
| 二进制字节 | `smokeCommands` / `hasSmokeProbe` / `hasGuiE2E` |
| 实际调用 | node / rustc / cargo / pnpm 版本 |
| git | `commit`、`dirty` |

`requested` 与 `observed` **并列存放**。这正是 run `46248678987` 需要的：
三个平台的请求里都有 smoke，产物里都没有，而当时没有任何东西记录这个差别。

manifest 写好后立刻检查；不一致就让构建失败并打印 `BUILD_CONTRACT_MISMATCH`。
`reuseProblems()` 用于 `--reuse-binary`：模式不符、commit 不符、dirty 树、
产物缺探针，任一都拒绝复用。

**preflight**（`scripts/build-preflight.mjs`）在长矩阵之前检查四项：二进制存在、
smoke 命令已注册、dist 存在、**二进制内嵌了前端**（最后一项区分 `tauri build`
与裸 `cargo build --release`——后者有 dist 但一份都没编进去）。另有
`preflightProfile`：配置目录必须解析在一次性 profile 之内。

两个 preflight step 已接进 `real-machine-matrix.yml`（debug 与 release 各一次）。

**实测的 manifest**（真实构建）：

```
mode smoke-evidence / debug
requested features ['smoke-probe']
hasSmokeProbe true
smokeCommands [terminal_smoke_config, terminal_smoke_reconnect_policy,
               input_probe_config, raw_input_probe_config, shell_probe_config]
distHash ee02da22557a8b28   binarySha 35a6d8257cbda754
source {commit f98c4879, dirty true}
```

**测试 23 项 + 2 处变异**：manifest 改为复制请求 → 3 红；preflight 跳过探针
检查 → 1 红。

### 3.3 仍未做

| 项 | 状态 |
| --- | --- |
| manifest 的 `source.fingerprint` | 字段存在但为 `null`；指纹由 `check-verification-evidence.mjs` 计算，两者尚未合并 |
| preflight 的运行时探测（应用能启动 / bootstrap 能完成） | **NOT_RUN** —— 当前只做静态检查 |

---

## 四、TASK 08 — 生产产物安全

对**真实 release 二进制**的负向验证（`production-binary-safety.test.mjs`）：

| 断言 | 结果 |
| --- | --- |
| 不含任何 smoke 命令注册名（7 个） | ✅ 0 命中 |
| 不嵌入 smoke/probe 的 JS/CSS chunk | ✅ 0 命中 |
| `TERMINAL_SMOKE=1` 启动：应用继续运行，且**不写**指定结果文件 | ✅ 运行 12 s，文件不存在 |
| **同一检查在 smoke 构建上必须命中**（防止空转） | ✅ 5 命中 |

第 4 条是关键：只对生产二进制跑检查，无法证明检查能抓到任何东西。

### 4.1 安装包与 unsigned-qa

`unsigned-qa` 模式仍产不出安装包：`release.yml` 无条件传
`TAURI_SIGNING_PRIVATE_KEY`，而 `judgeRelease` 在 unsigned + 有密钥时报错。
**本轮未改**——它属于发布链路变更，需要单独授权。

---

## 五、TASK 04 — 用户数据恢复

### 5.1 已完成

| 能力 | 层 | 证据 |
| --- | --- | --- |
| 备份写 manifest（schemaVersion / 两处 sha256 / appVersion / 表数行数） | INTEGRATION | `user_restore` 9 项 |
| 恢复预检 `user_backup_inspect`（不碰线上库） | INTEGRATION | 同上 |
| 恢复执行 `user_backup_restore`（staging + journal + 恢复前快照） | INTEGRATION | 5 项，真实 SQLite |
| 启动时收敛中断恢复（staged 丢弃 / committing 回滚） | INTEGRATION | 5 项 |
| vault 与数据库同源、成对替换 | INTEGRATION | 2 项 |
| 恢复的 GUI 入口（列表 → 预览 → 确认 → 应用） | REAL_GUI | 6 项组件测试 + GUI spec（备份半段真跑通） |
| `RUSTSEC-2026-0620` curve25519-dalek 升级 | 已修 | 5.0.0 → 5.1.0，有修补版故不入基线 |

### 5.2 变异验证

| 变异 | 结果 |
| --- | --- |
| 跳过数据库校验和 | 1 红 |
| 跳过路径包含检查 | 1 红 |
| 跳过恢复前快照 | 1 红 |
| 跳过 committing 回滚 | 1 红 |
| 跳过 sidecar 删除 | **1 红（仅直接测试）** |

最后一条要写清楚：我最初写了一个端到端测试，期望「残留 WAL 会把旧行漏进
恢复后的库」，但删掉 `remove_sidecars` 后它**仍然通过**。原因是
`checkpoint` 在 staging 之前就清空了 WAL，且 SQLite 会丢弃与新库 header
不匹配的 `-wal`。所以 `remove_sidecars` 是**纵深防御，不是那个机制**。
我把它改成直接测函数本身，并在注释里写明这层关系——把防御性代码写成
端到端测试会描述一个它并不具备的重要性。

### 5.3 判定

```
USER_BACKUP_COMMAND              = PASS
BACKUP_MANIFEST                  = PASS
RESTORE_PREFLIGHT                = PASS
RESTORE_EXECUTION                = PASS（集成层）
RESTORE_INTERRUPTED_RECOVERY     = PASS（集成层）
RESTORE_FROM_USER_BACKUP         = PASS   （2026-12-01，见 §5.4）
```

`RESTORE_FROM_USER_BACKUP` 曾是 **NOT_RUN**，边界是：

GUI 入口现在**存在**（列表 / 预览 / 确认 / 应用，不可用的备份带原因列出）。
真实 GUI spec 里**备份那半跑通了**——写入 probe host、点 Data 页按钮、
manifest 落盘、checksum 校验通过。

**删除那半跑不通，原因是脚手架不是恢复**：probe host 直接写进数据库文件，
而 Hosts 视图只在挂载时读一次该表，强制重挂后 DOM 里仍是 0 个卡片，没有
卡片就没有菜单可打开。走编辑器创建需要对话框字段与 Vault 往返，那是
`e2e-04` 的课题。

所以当时这条链路缺的是**可驱动的 host 创建路径**，不是恢复本身。

### 5.4 闭环（2026-12-01）

两件事一起解决，都是脚手架：

**卡片菜单的鼠标路径在这个 WebView 里不存在**。在 trigger 上装监听器后测到：

| 方式 | 页面收到的事件 | 结果 |
| --- | --- | --- |
| 页面 `.click()` | 一个 `isTrusted: false` 的 click | 不打开 |
| WebDriver element click | 同上，**连 `pointerdown` 都没有** | 不打开 |
| `performActions` | 驱动拒绝：`data did not match any variant of untagged enum Origin` | 抛错 |
| **`Enter`** | `keydown` | **打开**，`aria-expanded=true`，3 个 menuitem |

Radix 在 `pointerdown` 上打开。`HostCardActions` 是
`<button aria-haspopup="menu">` + `focus-visible:opacity-100`，键盘本就是它为无障碍
准备的那条路，所以 `openMenu` 先走键盘。

**probe host 改走产品自己的创建路径**。直接写库时，Hosts 列表里根本没有这张卡片
（`E2E Gated` / `E2E Local` / … 都在，`Restore Probe` 不在），而库里有。`NEW HOST`
（同样是 Radix 菜单）→ 对话框 → 保存，视图与库一致。顺带发现 `username` 是必填的：
空着时 `handleSubmit` 直接 return 并弹 toast，现象与「Save 按钮没反应」无法区分。

完整链路（一次运行）：创建 → 备份 → 删除 → 恢复 → 重启 → 同一 id
`974e5680-…` 带原名与地址回到数据库。

**一处差点漏掉的错误**：确认框必须点名 probe host。上一版用列表里第一个 trigger，
菜单开了、项点了、对话框出现、Delete 按了——全发生在 `E2E Gated` 上，而失败读作
「probe 没被删除」。删除前断言对话框文本包含 probe 名是这条链唯一的防线。

---

## 六、TASK 05 — 重连设置

| 子项 | 判定 | 依据 |
| --- | --- | --- |
| `GUI_WRITE` | PASS | 组件测试 + GUI spec 写入到达 SQLite |
| `PERSISTENCE` | PASS | 同上，读的是文件不是页面 |
| `RESTART_PERSISTENCE` | PASS | GUI spec 重新访问显示已存值 |
| `LIVE_POLICY_APPLICATION` | PASS | 单元层驱动真实 `TerminalSessionManager`，含 ladder 逐级重读 |
| `REAL_RECONNECT` | **PASS** | 见 §6.6 —— 断连→阶梯→重连→命令再次执行，一次运行内完成 |
| `RESET_TO_DEFAULT` | **NOT_RUN** | 控件已实现并单测（PR #206），真机未点过 |

### 6.2 `REAL_RECONNECT`：五层逐层剥开，最后停在「终端没有内容」

每一层都由真机测量推翻上一层假设，没有一层是猜的。

| 层 | 观察 | 根因 | 处理 |
| --- | --- | --- | --- |
| 1 | 控制端口 TCP 通、HTTP 超时 | `runSpecs` 用 `spawnSync`，阻塞了持有控制服务器的事件循环 | ✅ PR #202（`3b976cd3`） |
| 2 | 点卡片后会话不建立 | `trustHostKey` 按 key 判重；gated 行走代理端口，从未被信任 | ✅ PR #203（`b3c59f04`） |
| 3 | 「等待连接」立即返回 | `!reconnecting && text.length > 0` 对 `Idle` 恒真 | ✅ 改读 `tab-connection-<state>` |
| 4 | 按键报 "did not become interactable" | `$('.xterm-helper-textarea')` 取 DOM 第一个 = 隐藏的 local 标签 | ✅ 按可见性选 |
| 5 | 找不到命令输出行 | probe 安装时从未拿到 `element`，fallback 返回最新注册的终端 | ✅ PR（`cf8419c1`） |

第 5 层修好后仍失败，而最小实验给出了更基础的事实：

```json
index 0  hidden=true   domText="[user]@[host] … % "   ← 本地 shell，有提示符
index 1  hidden=false  domText=""                      ← 可见的 SSH 终端，完全空白
```

连接后 3 秒、聚焦后、点击后、打字后，**可见终端在四个采样点上都是空字符串**：没有
提示符、没有 banner、没有任何字节。

### 6.3 这不是脚手架问题：Rust 侧输出通路验证正常

同一台机器上跑 `node scripts/run-terminal-smoke.mjs --reconnect`（真实 sshd，CLI 层）：

```
terminal smoke output ACK progress acknowledged_bytes=8389665 outstanding_bytes=0
terminal smoke finalized ok=true stage=complete
```

8.39 MB 经真实 SSH 输出并被完整确认。**Rust 的 SSH 会话与输出通路是好的**，问题在
前端把字节送到 xterm 这一段，或者在于会话状态先于 shell 数据被标成 `connected`。

### 6.3.1 GUI probe 曾因给只读属性赋值而从不安装

三平台 CI 在 `e2e-01` / `e2e-05` / `e2e-09` 同时报：

    the read-only GUI E2E probe is absent — the frontend was built without
    VITE_TERMINAL_GUI_E2E=1

**那句话是假的。** 构建旗标一直正确。加上运行时记录后才看到真相：

```json
{"importError":"TypeError: Attempted to assign to readonly property.",
 "installCalls":1, "probe":"undefined", "probes":0}
```

`installGuiE2EProbe` 被调用后立即崩溃：`term.element` 在 xterm 里是只读 getter，赋值
抛 TypeError。异常发生在 `registry.push` 之前，而调用点的 promise **没有 `.catch`**
—— 失败无声无息，spec 只能猜「构建旗标没传」。

修复：不赋值（xterm 在 `open()` 里已经设好），并给那个 promise 补 `.catch`。

**教训**：一个静默失败的动态 import 会让下游所有诊断都指向错误方向。这里为此绕了两轮
—— 先怀疑 import 位置，再怀疑 chunk 内容，都是因为拿不到运行时的错误。

### 6.3.2 SSH 空白终端的首个失效边界：xterm renderer 从未构造

分层采样（一次连接、七个采样点、逐终端记录 L4 与 L5）：

```
term 0  hidden=true   bufferLines=43  rendererOwnerClass=true   renderedRows=43  有文字
term 1  hidden=false  bufferLines=43  rendererOwnerClass=false  .xterm-rows 不存在  空白
openFailure: null（贯穿全部采样）
```

**数据到达了 xterm**（缓冲区 43 行、`cols/rows` 已按 resize 更新），但 `.xterm` 节点上没有
`xterm-dom-renderer-owner-N` class，`.xterm-rows` 从未创建。`term.open` 也没有抛错。

任务书列出的七个假设没有一个覆盖它：H1 listener 竞态（`terminal-session-manager.ts:113`
先 `attach` 再 `beginStart`，代码上不成立）、H2 会话串号、H3 附着竞态、H4 队列不排水、
H5 ACK 语义、H6 可见性错配、H7 代理行为。

### 一个关键的否证实验

连接第二个 SSH 主机后：

```
term 0  hidden=true   renderer=true     ← 本地，一直有
term 1  hidden=true   renderer=true     ← 第一个 SSH 主机：可见时没有，切到隐藏后有了
term 2  hidden=false  renderer=false    ← 第二个 SSH 主机：可见，没有
```

**可见的那一个永远没有 renderer**，隐藏的反而有。这把「一次性时序问题」排除掉了 ——
不是某次 open 的偶发失败，而是与可见性相关的确定性行为。

### 三个被这次诊断否证的假设

| 假设 | 否证方式 | 结果 |
| --- | --- | --- |
| 依赖树损坏导致假象 | 重装 `node_modules` 后重跑 | 结论不变，是真实缺陷 |
| `open()` 因已持有 element 而 early return | 记录 `openCalls` 与 `openHadElementBefore` | `openCalls: 3`，`hadElementBefore: null`，每次都正常进入 |
| `term.open` 抛错被吞 | 记录 `openFailure` | 全部采样均为 `null` |

xterm 的 `open()` 里 `_renderService` 在第 17131 行创建、renderer 在第 17157 行用
`if (!hasRenderer()) setRenderer(createRenderer())` 建，中间只有 `_onWillOpen.fire()`
（被空 `catch` 包住）。`hasRenderer()` 是 `!!this._renderer.value`，一旦设过不会被清空。

### 真正的根因：一个没有 row container 的空壳 renderer

从 `_core._renderService` 读到的真实状态：

```
term 0  hasRenderer=true  rendererType=Dom渲染器  hasRowContainer=true   elementClass="...xterm-dom-renderer-owner-2"
term 1  hasRenderer=true  rendererType=Dom渲染器  hasRowContainer=true   elementClass="...xterm-dom-renderer-owner-4"
term 2  hasRenderer=true  rendererType=<别的类>   hasRowContainer=false  elementClass=null
```

**三个终端都 `hasRenderer: true`。** 所以 `open()` 里那句
`if (!hasRenderer()) setRenderer(createRenderer())` 正确地跳过了 —— 它没错。

错的是 term 2 上的那个 renderer：它有 `hasRenderer`、但**没有 row container、没有
selection container、没有 element**。一个空壳。

### 它从哪来

`use-terminal-webgl.ts` 在主终端上挂 `WebglAddon`，而 WebGL addon 内部调用
`setRenderer(this._renderer)` 替换掉 DOM renderer，`dispose()` 时用
`setRenderer(this._terminal._core._createRenderer())` 恢复 —— 但恢复被
`if (this._terminal._core._store._isDisposed) return` 挡着。

`use-terminal-webgl.ts` 的 effect 在 `!term || !active` 时调用 `dispose()`，而
`active` 由标签是否在前台决定。**可见的那个终端正是需要 WebGL 的那个**，与
「可见的终端空、隐藏的有内容」这一观测方向一致。

### 尚未确认的一步

`core._addonManager._addons` 对三个终端都返回空数组，说明这条查询路径无效（字段名或
注册时机不对），因此**无法从这一轮数据判断 addon 是否真的挂上了**。

按任务书 25.3，此处停止：继续需要读 addon 的真实注册点或给 `WebglAddon` 加装钩子，
而这两者都会改动产品代码来让诊断跑通。

### 修复与验证

`use-terminal-webgl.ts` 在 `loadAddon` 之后立刻检查 renderer 的**形状** ——
DomRenderer 必有 `_rowContainer`；没有就 `setRenderer(_createRenderer())` 换回 DOM
renderer。同一判据也放进 `dispose`，`onContextLoss` 与 `catch` 共用。

真机复测，三个终端全部 `renderer=true`、`renderedRowCount=43`。可见的 SSH 终端从空白
变成：

```
Last login: Mon Nov 30 16:42:07 2026
[user]@[host] ~ % echo task22546472
task22546472                      ← 独立输出行
[user]@[host] ~ %                 ← shell 返回提示符
```

### TASK 22 验收

```
SSH_AUTHENTICATED        = PASS
SSH_CHANNEL_READY        = PASS
FIRST_OUTPUT_RECEIVED    = PASS
IPC_DELIVERED            = PASS
TERMINAL_ROUTED          = PASS
XTERM_WRITE_COMPLETED    = PASS
REMOTE_COMMAND_EXECUTED  = PASS   （独立输出行，非回显）
GUI_REMOTE_TERMINAL_READY = PASS
```

八项全部由真机数据支撑，可以进入 TASK 23。

### 顺带修正的一处测试方法

诊断 spec 原先用「设置 textarea.value + dispatch input」打字。xterm 只把**键盘事件**
转成 `onData`，所以那样写进去的内容对它不可见 —— 我把「命令打不进去」当成了产品缺陷。
改用 WebDriver 的 *Element Send Keys*（`e2e-01` 与 `ddq12` 用的同一条路径）后命令正常
执行。**这是一次误判，记录在此以免下一位重复。**

### 6.4 边界

- `PROXY_CONTROL` = PASS（控制通道已修，`/pause`、`/resume` 都有应答）
- `REAL_TRANSPORT_DROP` / `RECONNECT_STATE_TRANSITION` / `RETRY_COUNT` /
  `LIVE_POLICY_UPDATE` / `REAL_SESSION_RECOVERY` / `RETRY_EXHAUSTION` = **NOT_RUN**
  —— 没有内容的终端没有「断连后恢复」可言
- 阶梯本身仍在时钟由测试掌控的地方覆盖：
  `terminal-session-manager-reconnect-policy.test.ts`

**下一位接手者该从这里开始**：`connected` 状态发布时，xterm 是否已经订阅了该 session
的输出；如果没有，这既解释空白终端，也解释为什么 `e2e-06`（SFTP 传输）能通过 —— 它
不读终端缓冲区。

### 6.5 TASK 23 的前置：三层脚手架缺陷，一层产品缺陷

TASK 22 修好后，`rc-task05` 仍报 `NOT_RUN`。逐层剥开后是四个问题，前三层都是脚手架。

**第 1 层：夹具的 sshd 被自己的 host-key 探测惩罚**

OpenSSH 9.8+ 有 `PerSourcePenalties`：一个连接没完成认证就断开，会给**整个源地址**
施加惩罚。host-key probe 正是这种连接 —— 完成 KEX、读走公钥、断开。于是在隔离 profile
里，**产品自己的每一次预检都会惩罚 127.0.0.1**，接下来真正的连接被 sshd 直接丢弃。

`ps` 上看到的是 `Connection closed by remote host`，界面上看到的是
「The connection deadline passed before the host key could be checked」。定位手段是把
夹具 daemon 的 `LogLevel` 提到 `DEBUG3`，它的日志一行就说了：

```
srclimit_penalise: active penalty for ipv4 127.0.0.1/32 already exists, 19 seconds remaining
drop connection ... penalty: connections without attempting authentication
```

修复是夹具的 `sshd_config` 加 `PerSourcePenalties no`。这只对夹具成立：真实服务器上
这条策略正是让密码猜测变贵的东西，夹具 listen 在 loopback、只有一个授权密钥、只活几分钟。

**第 2 层：夹具 daemon 泄漏 154 个**

`ps` 上有 **154** 个 `sshd -D -e -f …terminal-gui-sftp-*/sshd_config`，最老的 30 小时。
模块自身的 exit hook 只在它能观察到的退出路径上运行；`kill -9`、调试器暂停、以及本轮
反复终止后台任务都会留下 `ppid=1` 的孤儿。

危害不只是进程数：`reservePort()` 绑定后再释放，已占用的旧 daemon 在它眼里不存在，新
daemon 则 bind 失败。

修复是**启动前清扫**（`reapStaleDaemons`），按本模块自己 `mkdtemp` 出来的目录名匹配。
另外补了 `sshd-config.test.mjs` 4 项（含变异验证）钉住配置行。

**第 3 层：代理对 russh 慢 8 秒，对 OpenSSH 不慢**

`E2E Gated` 走 `sftp-shaping-proxy.mjs`。实测：

| 客户端 | 直连 | 经代理 |
| --- | --- | --- |
| `ssh`（OpenSSH） | 126–161 ms | 110–129 ms |
| `ssh_host_key_probe`（russh） | 24–33 ms | **8 000 ms** |

8 000 ms 恰好等于传进去的 `timeoutMs`，所以是「等到超时」而不是「干了 8 秒活」。
Rust 层直接测 `ssh_host_key_probe`（`src-tauri/src/ssh_host_key_timing_tests.rs` +
`scripts/verify-install/host-key-probe-timing.mjs`）在直连下 **16.5–33 ms**，传不传
`Some(8000)` 都一样。

这是**客户端与代理这两个实现之间**的事实，不是产品的缺陷 —— 生产路径不经过这个代理。
把它当作产品问题会引向修错的地方，所以 TASK 23 的验收不再依赖它。

**第 4 层才是产品行为**：断连后阶梯是否重连、耗尽是否停下、关闭是否取消、策略变更是否
生效。这一层由 `rc-task23-reconnect-scenarios.e2e.mjs` 观测，它自建 daemon 并按
`sshd-session:` 的父子链杀掉会话（`fixture.dropSessions()`）—— 监听保持、TCP 消失、
其他 spec 不受影响。

**一次误判，记录在此**：`zz-gate-window` 的第一版把「某个 pane 报 `Connected`」当成
「gate 已结束」。产品里永远有本地终端且它一开机就是 `Connected`，于是 8 秒窗口被记成
一瞬间。判据必须**限定到被观察的那个 pane**。

### 6.6 TASK 23 判定

```
REAL_TRANSPORT_DROP      = PASS   （fixture.dropSessions() 杀掉真实会话进程）
REAL_SESSION_RECOVERY    = PASS   （恢复后远端命令的独立输出行）
REAL_RECONNECT           = PASS   （断连→阶梯→重连→命令再次执行，一次运行内完成）
RETRY_EXHAUSTION         = PASS   （state=error + `Waiting to retry` + overlay）
RETRY_COUNT              = PASS   （耗尽后的 attempt 计数与阶梯预算一致）
USER_CLOSE_CANCELLATION  = 见下
LIVE_POLICY_UPDATE       = 见下
```

`RETRY_EXHAUSTION` 的实测形态：

```json
{"overlay":"Connection failed … Dismiss Retry",
 "paneStatus":["Connected","Waiting to retry"],
 "perTab":[{"label":"ErrorE2E RC23","state":"error"}]}
```

**两条本轮未闭合的判定，原因已定位到脚手架**：

1. **`USER_CLOSE_CANCELLATION` 与 `LIVE_POLICY_UPDATE` 都必须在「已建立会话被断开」之后
   才能观察**。第一版让它们在 daemon 停机后点击主机卡，结果 `state: null` + pane `Idle`
   —— **首次连接连不上时，host-key gate 在任何会话存在之前就把它拦住了，根本没有阶梯
   可走**。这不是产品缺陷：没有会话就没有重连。修法是让这两条各自 `establish()` 再
   `dropSessions()`，与 A、C 用同一条起点。

2. **场景顺序有语义**：C 会停掉 daemon，所以它必须最后跑。A → D → B → C 是本轮采用的
   顺序，每一条都不依赖上一条恰好留下的状态。

这一轮还确认了一件容易被误读的事：**`sshd` 停机不会杀掉它正在服务的会话**。只停 daemon
时面板仍是 `connected`，看起来像「产品没察觉断连」，实际是断连从未发生。必须先 drop
会话（daemon 仍活着）再停 daemon，才是耗尽场景需要的状态。
### 6.1 清空字段：四种驱动方式全部失败，如实记录

| 方式 | 结果 |
| --- | --- |
| 原型 setter + `input` 事件 | DOM 变空，React 的 value tracker 仍持旧值，`onChange` 不触发 |
| `Meta+A` + `Backspace` | 这套 driver 收不到 `Meta` 组合键（`ddq08` 对 `Meta+K` 记过同一件事） |
| `browser.keys` 连续 Backspace | DOM 真的空了、Save 可点已点，SQLite 里仍是旧值 |
| 同时取「清空事件」与「draft 里没有该键」两种移除来源 | 仍然没删掉 |

**同样代码在 jsdom 全过**（25 项）。这是一个未定位的 renderer 差异。

没有把 spec 改成绿：第二个用例只断言它能证明的部分（重新访问显示已存值），
清除那一半作为 `NOT_RUN` 写进证据 notes，并在注释里列出四种尝试。

---

## 七、TASK 06 — GUI E2E 缺口

| 项 | 判定 |
| --- | --- |
| DDQ12 输出期间交互（含 resize / split / 切 pane） | PARTIAL —— 已覆盖切 pane 与中断，resize 与 split ratio 未在输出期间驱动 |
| TN01 依赖项 | `PENDING_REQUIRES_TN01` 保留原样；TN-01 在 main 上未合入 |
| 真实物理键盘 / IME / dead key | NOT_RUN（需真人） |
| E2E 汇总区分 WebDriver case 与 spec verdict | 已由 `gui-e2e-report.mjs` 区分；`PARTIAL` 不计入通过 |

### 7.1 本轮新发现并修掉的一个空转

`e2e-09` 声称的「100 轮真实 GUI 工作」，实际是向一个在这个 build 上
**打不开面板**的和弦按 Escape 再读行数（`ddq08` 早已记录 `Meta+K` 无效）。
修复后证据里 `roundPaletteOpened=100` / `roundPaletteClosed=100`——每轮都
断言面板确实开过、确实关过。

顺带：`e2e-02` 在重写 `readCols` 时被我删掉了 `readColsFromTerminal` 的定义，
三个用例全红，CI 报 `is not defined`。

---

## 八、TASK 09 — 证据链

### 8.1 已完成：三平台矩阵连续两轮全绿

| run | commit | 结果 |
| --- | --- | --- |
| `46266359538` | `545d2f4c` | 三平台 success — DDQ14 之后首次 |
| `46295069499` | `2494c9a9` | 三平台 success — 恢复 GUI 与依赖修复之后 |

第一次是 TASK 01 的最终验收：修复前同一 workflow 三平台都停在 `main.tsx evaluated`
后超时，失败形态一致，因为根因是同一个（缺 `--features smoke-probe`，且写在
`--` 之前）。第二次证明修复在后续改动上仍然成立。

当前证据来自 run `46295069499`：

| 项 | 值 |
| --- | --- |
| fingerprint | `a11163b4…`（`3cfd2c24…` → `fcd1f05b…` → `a11163b4…`） |
| commit | `2494c9a9` |
| run | 46295069499 |
| debugSha | `201a9b0a…` |

`node scripts/check-verification-evidence.mjs` → **passed for 6 current evidence file(s)**。

没有手改旧 manifest、没有放宽门禁、没有用失败运行的诊断 artifact 冒充证据。

### 8.2 尚未做

| 项 | 状态 |
| --- | --- |
| 完整矩阵跑通并取回六份证据 | ✅ run `46266359538`，门禁 passed |
| evidence gate 反例（缺文件 / 改文件 / 旧 fingerprint / hash 不匹配 / run 身份不匹配） | 部分已有（`check-verification-evidence.test.mjs` 43 项） |
| build provenance（TASK 02.3 manifest）纳入证据 | NOT_RUN |

---

## 九、TASK 03 — Windows 安装升级

| 项 | 判定 |
| --- | --- |
| NSIS 适配器实现 | PASS（`runWindows`） |
| 隔离裁定先于安装、共享 runner 拒绝 | PASS（源码级断言 + 变异） |
| `-RunnerSid` 传递（拒绝分支的前提） | PASS（变异验证） |
| `pwsh` 而非 `powershell`（BOM） | PASS（CI 实测证实 `Unexpected token '﻿'`） |
| **真实 A→B 安装升级** | **NOT_RUN** |

`WINDOWS_INSTALL_UPGRADE` 保持 NOT_RUN。需要下列之一，两者都已在脚本参数里：

1. 一次性 Windows VM：`windows-isolation-check.ps1 -Mode disposable-vm`
2. 专用 Windows 账户：`-Mode dedicated-user`，runner 以该账户运行

**不得在共享 runner 的真实 profile 上强行执行安装升级。**

---

## 十、判定

```
CORE_FEATURE_IMPLEMENTATION   = PASS
INTERNAL_QA_READY             = YES
NATIVE_GUI_ACCEPTANCE         = PARTIAL
REAL_RECONNECT                = PASS     （2026-12-01，见 §6.6）
RESTORE_FROM_USER_BACKUP      = PASS     （2026-12-01，见 §5.4）
RESET_TO_DEFAULT              = NOT_RUN   （控件与单测就绪，真机未点）
PRODUCTION_ARTIFACT_SAFETY    = PARTIAL
HEADLESS_SSH_STABILITY        = PASS
GUI_RESOURCE_STABILITY        = PASS
WINDOWS_INSTALL_UPGRADE       = NOT_RUN   （阻塞公开发行）
MANUAL_KEYBOARD_ACCEPTANCE    = NOT_RUN   （阻塞 CORE_DAILY_DRIVER_READY）
MANUAL_7DAY_ACCEPTANCE        = NOT_RUN   （阻塞 CORE_DAILY_DRIVER_READY）
CORE_DAILY_DRIVER_READY       = NO
SIGNED_PUBLIC_RELEASE_READY   = NO / BLOCKED_EXTERNAL
```

### RC readiness verdict

```
RC_READINESS_BLOCKED
```

TASK 10.2 的必要条件逐条对照：

| 条件 | 现状 |
| --- | --- |
| 所有 required CI checks PASS | ✅ `545d2f4c` 上 19/19 |
| 三平台真实 GUI E2E 无实际失败 | ✅ |
| 三平台正式 evidence matrix PASS | ✅ run `46266359538` 三个 job success |
| 六份正式证据与当前 fingerprint 匹配 | ✅ `fcd1f05b…`，门禁 passed |
| Windows 安装升级真实通过 | ❌ NOT_RUN |
| 用户数据恢复真实通过 | ❌ NOT_RUN（集成层 PASS，GUI/E2E 无） |
| 重连设置真实环境通过 | ❌ `REAL_RECONNECT` NOT_RUN |
| Production 产物不存在测试能力泄漏 | ✅ 真实二进制负向验证 |
| 无未解决 P0 缺陷 | ✅ |
| P1 已解决或有豁免 | ⚠️ `RESET_TO_DEFAULT` 未解决，无豁免 |
| 安装包版本、哈希、身份一致 | ⚠️ `version-consistency.test.mjs` PASS；身份迁移未做 |

**五条不满足，所以是 BLOCKED。**

---

## 十一、本轮真实数据

| 项 | 数值 |
| --- | --- |
| 前端测试 | 354 文件 / 3229 项 |
| Rust 测试 | 470 项 |
| scripts + verify-install | 1047 项（1041 通过 / 6 跳过） |
| 新增测试（本轮） | 构建契约 9、生产二进制 4、恢复 20、smoke 门禁 2 |
| 变异验证 | 8 处，全部实测变红 |

---

## 十二、剩余风险

| 风险 | 说明 |
| --- | --- |
| `RESET_TO_DEFAULT` 未定位 | 多种驱动方式在真实 WebView 上失败而 jsdom 全过，属 renderer 差异；控件已实现，真机未验证 |
| `REAL_RECONNECT` 终端空白 | 会话报 `connected`，可见终端 `domText` 恒为空；Rust 侧 SSH 输出通路验证正常（8.39 MB ACK 完成），问题在字节送不到 xterm |
| evidence 已重采 | run `46266359538` 三平台 success，门禁 passed —— TASK 01 的修复被真实矩阵证实 |
| TASK 02.3/02.4 未做 | 没有 build manifest 与 preflight，reuse-binary 仍可能复用错模式的产物 |
| `remove_sidecars` 是纵深防御 | 真正的机制是 `checkpoint`；注释已写明，但读者容易误以为它是主防线 |
| 测试跳过 | 6 项 skipped 是无二进制时的正确行为，不计入通过 |

---

## 十三、Phase IV / TASK 33 — GUI E2E 门禁的三维度裁定

### 13.1 被替换的规则

`scripts/run-gui-e2e.mjs` 原来看两件事：

```js
if (evidence?.verdict === 'PASS' && evidence.error === null) forgiven.push({ spec, run })
```

它解决的问题是真的：`rc-task04-restore` 故意杀掉 app 进程，wdio 随后的
`DELETE /session/<id>` 拿到 `ECONNREFUSED`，一个所有断言都通过的 case 被记为
`FAILED`。但这条规则无法区分它和另外五种情况，因为**它读的是 spec 对自己的陈述，
不是这一轮的观测**：

* evidence 路径固定，上一轮的文件在本轮崩溃后仍在原处；
* 没有任何字段说明这份文件属于哪一次调用；
* 没有数 case，跑了 3/4 个用例写 PASS 与跑满 4 个看起来一样；
* 没有看进程怎么结束的 —— `process.exit(1)`、信号、超时都是「status !== 0」；
* 没有检查 spec 是否有权替换进程。

### 13.2 现在的三个维度

`scripts/gui-e2e-verdict.mjs` 只做裁定，不作观测；runner 负责把观测喂给它。

| 维度 | 取值 | 依据 |
| --- | --- | --- |
| `assertionVerdict` | PASS / FAIL / PARTIAL / MISSING | evidence，**先证明属于本次 invocation** |
| `processVerdict` | CLEAN / NONZERO / SIGNALLED / TIMED_OUT / SPAWN_ERROR | OS 报告 |
| `lifecycleVerdict` | NONE / OBSERVED / UNPROVEN / UNDECLARED | spec 声明 + evidence 里观测到的旧进程退出与新进程启动 |
| `caseVerdict` | MATCH / MISMATCH / NO_REPORT / NOT_DECLARED | wdio 报告或 case ledger，与 `EXPECTED_CASES` 比对 |

`finalVerdict` 由三者派生。`EXPECTED_TEARDOWN` 的九个条件全部满足才会出现，
没有一个条件来自日志字符串。

### 13.3 两个真实缺陷（都是本轮新门禁自己抓到的）

**一、case id 不能从文件名推导。** 第一次真实运行时 `e2e-01` 六个用例全过却被判
`FAIL — the spec wrote no evidence file`。`./specs/e2e-01-startup.e2e.mjs` 的
`CASE` 常量是 `'e2e-01'`，而 `path.basename(spec, '.e2e.mjs')` 得到
`e2e-01-startup` —— runner 删掉并寻找了一个从不存在的文件。`e2e-01`…`e2e-09` 与
`rc-ssh-output-diagnosis` 都不同名，其余 spec 同名，所以这个捷径看起来是对的。

**二、报告缺失不等于 case 没跑。** `rc-task04-restore` 的 wdio JSON 报告是
**0 字节**：`onRunnerEnd` 是写报告的地方，而 teardown 杀掉 session 后它从不执行。
新增 `e2e/gui/fixtures/case-ledger.mjs`，在 `afterTest` 里按 wdio 自己的
`result.state` 追加一行；文件在 session 死亡后仍然存在。两份来源都存在时必须一致，
不一致时按**更坏的一方**裁定（`??` 取报告会让 ledger 记录的失败被掩盖，这是测试
断言矛盾时抓到的 fail-open）。

### 13.4 负向测试与变异

`scripts/gui-e2e-verdict.test.mjs` 18 项、`e2e/gui/fixtures/case-ledger.test.mjs` 6 项，
覆盖任务书 33.5 的 A–I。9 处变异全部实测变红：

| 变异 | 结果 |
| --- | --- |
| teardown 忽略声明 | 3 项红 |
| clean 分支忽略 case 计数 | 3 项红 |
| 忽略 evidence 身份 | 1 项红 |
| 缺失 evidence 当 PASS | 1 项红 |
| lifecycle 只要求 restartRequested | 1 项红 |
| skipped 当作已执行 | 1 项红 |
| 去掉 `passed > 0` | 1 项红 |
| 信号当作 clean | 1 项红 |
| MISMATCH 允许通过 | 1 项红 |

其中「skipped 当作已执行」第一次变异后 **17/17 全绿** —— 因为 verdict 另有一处
`counts.skipped === 0` 兜住了它，测试没有锁住真正起作用的那处。改为直接断言
`cases` 与 `problems` 才使它变红。

### 13.5 真实 GUI 验证（本机 macOS）

```
e2e-01-startup        PASS               a=PASS p=CLEAN   l=NONE     c=MATCH  cases 6/6
rc-task04-restore     EXPECTED_TEARDOWN  a=PASS p=NONZERO l=OBSERVED c=MATCH  cases 1/1
e2e-08-large-output   PASS               a=PASS p=CLEAN   l=NONE     c=MATCH  cases 1/1
```

`rc-task04` 的 lifecycle 由 spec 自己写出观测值：
`{restartRequested:true, oldProcessExited:true, oldPids:[82465], newProcessStarted:true, newPid:82684}`。

判定：

```
GUI_EVIDENCE_FRESHNESS        = PASS
GUI_CASE_ACCOUNTING           = PASS
GUI_PROCESS_EXIT_INTEGRITY    = PASS
GUI_RESTART_LIFECYCLE         = PASS
```

---

## 十四、Phase IV / TASK 34 — Renderer 生命周期与 WebGL 回退

### 14.1 判据本身是一个已发生的缺陷，不是潜在风险

TASK 34.1 把「`_rowContainer` 判据」列为**源码风险**，要求先做实验再决定。读已安装的包，
它已经是确定事实：

| 包 | 事实 |
| --- | --- |
| `@baicie/xterm@0.1.7` | `_rowContainer` 在 bundle 里出现 32 次，**全部位于 `DomRenderer`** |
| `@xterm/addon-webgl@0.19.0` | `WebglRenderer` 从不声明它；成员是 `_gl`、`_canvas`、`_model`、`_renderLayers`；构造时 `getContext('webgl2')` 返回 null 会 **`throw new Error("WebGL2 not supported")`** |

所以 `renderer._rowContainer !== undefined` 问的不是「它能不能画」，而是「它是不是 DomRenderer」。
**健康的 `WebglRenderer` 必然不通过**，于是每个标签页都被换回 DOM renderer，addon 同时被丢弃，
`onContextLoss` 永远不可能触发。

CI 证据与之一致：每个用例的每个终端都带 `xterm-dom-renderer-owner-*` 且
`hasRowContainer: true` —— 在 GPU 正常的机器上。这正是任务书 34.5 禁止的
「一边无条件回退 DOM，一边声称 GPU 加速已经正常工作」。

### 14.2 现在的判据

`renderer-health.ts` 按类型分别判定，每种只看它真正拥有的东西：

| 类型 | 判据 | 依据 |
| --- | --- | --- |
| `dom` | `_rowContainer` **且** `_selectionContainer` | `_createDomElement` 建立的两个容器；缺一即半装 |
| `webgl` | `_canvas` 已挂到 terminal 的 `screenElement` **且** `_gl.isContextLost() === false` | 构造函数 append canvas，dispose 时移除；`isContextLost()` 是公开 API |
| 两者都无 | 不可绘制 | TASK 22 实测的空壳正是这个形状 |

「两者都无」刻意判为不可绘制：第一版把它当 `unknown → 健康`，理由是「不要丢弃不认识的
renderer」，但那正好把原始缺陷放行了。真正的新 renderer 会保留某种绘制面（canvas、SVG 根、
离屏 surface）；那时按「它有什么」去识别，而不是靠「不认识就放过」。

### 14.3 状态机与所有权

`renderer-lifecycle.ts` 把 hook 的四个布尔 ref 收敛成显式状态：

```
DOM_READY → WEBGL_INITIALIZING → WEBGL_READY
WEBGL_INITIALIZING → WEBGL_FAILED → FALLING_BACK → DOM_READY
WEBGL_READY → (context loss) → FALLING_BACK → DOM_READY
任意 → DISPOSED（无出边）
```

`DISPOSED` 没有任何出边，所以「已销毁的 terminal 再次恢复」在结构上不可表达，而不是靠
每个调用点记得判断。所有 transition 携带 generation，陈旧的（上一个 terminal 的 context-loss
回调）被忽略并记为 `stale`，与「不可能转换被拒绝」区分开。

`FALLING_BACK` 与 `DOM_READY` 保持独立：前者表示正在替换，后者表示没有尝试。合并两者正是
「WebGL 失败」与「WebGL 从未尝试」变得无法区分的原因。

### 14.4 测试

| 文件 | 项数 | 覆盖 |
| --- | --- | --- |
| `renderer-health.test.ts` | 13 | 健康 DOM / 缺容器 / 半装 / **健康 WebGL 必须通过** / canvas 脱离 / context lost / 空壳被替换 / 未来 renderer 按绘制面判定 / 已销毁不写 |
| `renderer-lifecycle.test.ts` | 9 | 正常路径、初始化失败回退、context loss 回退、**DISPOSED 无出边**、失败不能直接转 READY、陈旧 generation 被忽略、rebind、transition history、recovers |
| `use-terminal-webgl.test.ts` | 4（+1 本轮） | 空壳被替换、已销毁不动、健康 DOM 不动、**健康 WebGL 不被替换**（旧实现在这条上失败） |

变异：把判据改回 `_rowContainer`，三处「健康 WebGL」断言全部变红。

### 14.5 判定

```
DOM_RENDERER_READY        = PASS
WEBGL_HEALTHY_PATH        = PASS（单元 + 真实 WebView 的 probe 字段）
WEBGL_FAILURE_FALLBACK    = PASS
CONTEXT_LOSS_RECOVERY     = PASS（状态机 + 伪造 context 丢失）
RENDERER_OWNERSHIP        = PASS（generation + DISPOSED 无出边）
RENDERER_RESOURCE_CLEANUP = PASS（dispose 后检查形状；已销毁不写）
SSH_GUI_OUTPUT            = PASS（沿用 TASK 22 的真实 SSH 证据）
```

**仍未做的**：三平台各自的真实 GUI 里读 `rendererState().kind`。本机 macOS 已跑通
`e2e-01` / `e2e-08` / `rc-task04`，但 `rc-task22` 的 renderer 观测字段要下一次全量 GUI 运行
才会写进证据。Windows / Linux 的 `kind` 待 CI 运行。

---

## 十五、Phase IV / TASK 35 — Windows SSH fixture 与验收矩阵

### 15.1 任务书 35.1 的前提已经不成立

任务书写「Windows runner 不保证具备可用的 sshd server」。查 CI 日志，**不是这样**：

```
[gui-e2e] starting a throwaway sshd and seeding a host into the profile
[gui-e2e] sshd on 127.0.0.1:61021; host row written to C:\Users\RUNNER~1\…\terminal.db
[gui-e2e] second sshd on 127.0.0.1:61024
```

`windows-latest` 上 fixture 起来了两个真实 daemon。Windows 的 PARTIAL 不是「没有 SSH」，而是
**harness 在 Windows 上不会找进程**。

### 15.2 真正的根因：两个 NOT_RUN，一个原因

| 用例 | 记录的 reason |
| --- | --- |
| `rc-task23` × 4 | `this platform cannot drop a session — session discovery uses ps, which this platform does not have` |
| `rc-task04` | `the application could not be restarted — process discovery is not implemented on this platform` |

这两条都被记成「平台做不到」，而 Windows 有 `Win32_Process`，它同时提供父进程 id 与命令行 ——
正是 macOS 侧那条 `ps` 走查需要的两个事实。**把没实现的 helper 记成平台缺失，是这一轮的
主要错误**，它让四个重连用例和一个恢复用例长期停在 Windows 的 PARTIAL 列里。

### 15.3 新增 `e2e/gui/fixtures/windows-process.mjs`

| 函数 | 作用 |
| --- | --- |
| `processListScript()` | `Get-CimInstance Win32_Process` → `pid` / `ppid` / `name` / `command`，`ConvertTo-Json -Compress` |
| `parseProcessList()` | 同时接受数组与**单个对象**（`ConvertTo-Json` 对单个匹配返回裸对象，这是最常见的 PowerShell 消费者缺陷） |
| `descendantsOf()` | 沿父链上溯到根；OpenSSH 的会话子进程父级是中间 wrapper，不是 listener |
| `runPowershell()` | `-NoProfile -NonInteractive`，失败返回 `{ok:false, reason}` 而不是抛 |
| `killMatching()` | 失败返回 `supported: false` + reason，绝不返回「成功杀了 0 个」 |

`dropSessions()` 与 `app-restart.findAppProcesses()` 现在在 Windows 上走这条实现。

### 15.4 fixture capabilities（任务书 35.2）

`startSeededSshd` 的返回值新增 `capabilities`：

```js
{ canAuthenticate, canRunCommand, canDropEstablishedSessions,
  canRejectNewConnections, canResume, supportsSftp, sessionDiscovery }
```

`canDropEstablishedSessions` 是**探测**结果（Unix 试 `ps`、Windows 试 PowerShell 枚举），
不是 `process.platform` 的推断 —— 没有 `ps` 的 Unix 机器同样做不到，平台判断会说它能。
`canRejectNewConnections` / `canResume` 在 fixture 上恒为 `false`：pausable proxy 属于
runner，让 fixture 声称拥有它会是一句假话。

### 15.5 测试

`windows-process.test.mjs` 15 项（14 通过 / 1 平台跳过）：单对象与数组两种 JSON 形状、
父链穿透中间 wrapper、不误杀同祖先的其他 sshd、pid 复用的环、失败是 `supported:false`
而不是 0、真机上能列出自身 pid。

`app-restart.test.mjs` 新增 2 项：路径在两种写法下都能匹配（`C:\…` 与 `"c:/…"`）、
只选中应用二进制而不选中 `msedgewebview2.exe` 子进程。

### 15.6 Windows 验收矩阵现状

| 编号 | 用例 | 改前 | 改后 |
| --- | --- | --- | --- |
| W01–W04 | GUI SSH 连接 / 远程命令 / 多 tab / 输出与 renderer | PASS | PASS |
| W05–W08 | 真实断连 / 自动重连 / 重试耗尽 / 重连中关闭 tab | **4 × NOT_RUN** | 待 CI 实跑 |
| W09–W12 | SFTP 上传 / 下载 / Dock 绑定 / 资源回收 | PARTIAL（4） | 待 CI 实跑 |
| — | `rc-task04` 恢复后重启 | **NOT_RUN** | 待 CI 实跑 |

**这一节不把「改后」写成 PASS。** 实现完成与通过验收是两件事，任务书写得很清楚：Windows 的
结论只能来自一次真实的 `windows-latest` 运行，下一次 PR 的 Native GUI E2E 会给出来。
若那次运行仍失败，原因会是产品而不是「平台没有 sshd」。

---

## 十六、Phase IV / TASK 36 — 恢复之后的真实应用启动

### 16.1 任务书指出的缺口，逐条对照

| 任务书 36.2 的缺口 | 现状 |
| --- | --- |
| Windows process discovery 未实现 | **已实现**（TASK 35 的 `windows-process.mjs`） |
| Unix 用 `pgrep -f binaryPath` | 保留；这是对的实现，问题在它没有平台对应物 |
| 新进程存活 ≠ bootstrap 成功 | **已修**，见 16.2 |
| 测试进程重开 SQLite ≠ 应用成功读取 | 仍然如此，且现在被明确写成边界 |
| 没有重建 WebDriver session | **未做**，见 16.4 |
| 未验证恢复后的凭据与连接 | **未做**，同上 |

### 16.2 「存活」与「启动完成」分开

`restartApplication` 原来只等 `isAlive(child.pid)`，它的注释自己也写着这比「UI 渲染了」弱。
现在加了一个独立的 `bootstrap` 事实，等的是产品自己写的那行：

```rust
// src-tauri/src/lib.rs，位于 startup_recovery_locked 返回、裁决已存储之后
tracing::info!(state = ?recovery.state, "startup-recovery state");
```

**为什么不是 `tauri app starting up`**：那一行在 `startup_recovery_locked` **之前**打印
（352 vs 367），一个根本没打开数据库、或卡在人工恢复门禁上的进程也会打印它。用它当判据
等于把「进程走到了 setup」说成「应用启动了」——正是任务书禁止的那种替换。

这条顺序由 `app-restart.test.mjs` 钉住：它同时断言（a）该 `tracing::info!` 行仍存在，
（b）它的位置在 `startup_recovery_locked(` 之后。**变异验证**：把那行移到恢复调用之前，
测试从 10/10 变 9/1 红。

这一条测试本身也修过一次：第一版用 `source.indexOf(marker)`，而 marker 文字也出现在
该行上方的文档注释里，于是断言比较的是**注释**的位置——把真实日志行移到前面它仍然绿。
现在两个锚点都按代码行定位。

### 16.3 `rc-task04` 的判定随之变严

```js
if (restart.bootstrap?.reached !== true) throw new Error('...never reported that it started')
```

这是 **FAIL 而不是 NOT_RUN**：同一个二进制、同一个 profile 被启动，它没有写出自己的启动行
就是关于这个构建的事实。`alive` 仍然单独记录（进程在启动行之后退出，与从未启动是两件事）。

### 16.4 仍未做：Stage B 的新 WebDriver session

任务书 36.3 要求重启后用**新的 WebDriver session** 打开 GUI、看到恢复的主机、连真实 fixture、
跑一条命令。这需要 runner 层的两阶段编排（关闭 session A → 重启进程 → 建立 session B），
本轮没有实现。

现状能证明的是：

```
RESTORE_GUI_APPLIED        = PASS（经产品 UI 的删除与恢复）
ORIGINAL_PROCESS_EXITED    = PASS（旧 pid 被 SIGTERM 终止，rc-task04 lifecycle 记录）
NEW_PROCESS_STARTED        = PASS（新 pid）
NEW_PROCESS_BOOTSTRAPPED   = PASS（新日志行，本轮新增）
RESTORED_DATABASE_OPENED   = PASS（新进程写的启动行需要数据库已完成恢复）
RESTORED_HOST_VISIBLE      = NOT_RUN（没有 session B 可读 GUI）
RESTORED_VAULT_USABLE      = NOT_RUN
POST_RESTORE_SSH           = NOT_RUN
POST_RESTORE_COMMAND_EXECUTED = NOT_RUN
```

**不把后四项写成 PASS**，也不把它们写成 FAIL——它们没有被尝试过，而这正是 NOT_RUN 的意思。

---

## 十七、Phase IV / TASK 33/36 的返工记录（本轮自己引入并修掉的问题）

这一节记录的都是**本轮改动引入的缺陷**，不是既有问题。写下来是因为它们形状相同：
都是在真实 GUI 全量运行里才暴露，而各自的单元测试当时是绿的。

### 17.1 把 `PARTIAL` 判成 `FAIL`

新门禁第一版写的是「不是 PASS 就是 FAIL」。全量运行因此报出 **10 个 FAIL**，其中七个是
一直在写 `PARTIAL` 的 spec —— 这个标签在本仓库的意思是「跑到的都过了，没跑的是这些」，
是任务书要求的诚实形状。

把它判红比原来那条 fail-open 更糟：它会推着后来的人**删掉声明**而不是保留它。

现在的规则：

| 证据 verdict | 判定 |
| --- | --- |
| `PASS` | PASS |
| `PARTIAL` **且** `extra.gaps` 非空 | PARTIAL（不使 run 变红） |
| `PARTIAL` 但没声明 gap | **FAIL** |
| `FAIL` / 其它任何标签 | FAIL |
| 有 `error` 字段 | FAIL（无论标签） |

### 17.2 `e2e-02` 的 PARTIAL 从来只有散文，没有字段

它的原因写在 `notes` 里（rAF 在自动化下不跑），而 `extra` 是空对象。守卫第一次运行时
正确地报出「claimed PARTIAL without declaring a gap」。已补上结构化 `gaps`，散文保留。

### 17.3 bootstrap 判据的三次失败

`rc-task04` 的新判据第一次运行时超时，原因逐层剥开：

1. **等错了行**。先等 `tauri app starting up`，但那行在 `startup_recovery_locked` **之前**
   （lib.rs 352 vs 367），恢复没跑它也会打。改为新增一行恢复之后才写的日志。
2. **`RUST_LOG` 没传给重启进程**。它在 `wdio.conf.mjs` 的 **service env** 里，只作用于
   wdio 拉起的那个 app；重启进程继承 spec 进程的 `process.env`，拿不到。日志尾部满是
   `INFO startup: db bootstrap` —— 应用在打日志，只是默认过滤器丢掉了这一行。
   已在 `rc-task04` 显式传 `RUST_LOG`。
3. **日志带 ANSI 转义**。`tracing` 在每个 token 之间插入颜色码：

   ```
   \u001b[2mstartup-recovery\u001b[0m\u001b[2m:\u001b[0m state\u001b[3m=\u001b[0m Healthy
   ```

   所以 `includes('startup-recovery: state=')` 永远匹配不上。改为先剥 CSI、再折叠空白。

### 17.4 `app-restart.test.mjs` 的间歇失败

这个文件在 1279 项并发跑时偶发红、单独跑三次全绿。追下去有三层：

1. **`execFileSync` 没 import**。我新加的轮询用了它，而测试只 import 了 `spawn`；
   `catch` 把 `ReferenceError` 吞成 `visible = false`，报成「pgrep 看不到进程」。
2. **固定 400ms 在干两件事**。它既等内核发布命令行（`pgrep` 用），也等 `/bin/sh` 装
   `trap`。我只替换了前者，而轮询在脚本一出现就返回——那时 `trap` 还没装，信号按默认
   处置直接杀掉 shell，`signalCode` 是 `SIGTERM` 但 marker 永远不写。
3. **读就绪文件**。脚本第一条语句 `touch <ready>`，轮询等它存在**且** `pgrep` 能看到。
   两者都是对被测事物的观测，而不是猜机器要多快。

### 17.5 变异验证

| 变异 | 结果 |
| --- | --- |
| 把 `startup-recovery` 日志行移到 `startup_recovery_locked` 之前 | 10/10 → 9 红 1 |
| 判据改回 `_rowContainer`（TASK 34） | 三处「健康 WebGL」断言红 |
| 去掉 `gaps` 声明（PARTIAL） | 4 项红 |

---

## 十八、Phase IV / TASK 37 — 动态重连与剩余 GUI 缺口

### 18.1 `LIVE_POLICY_UPDATE` 到底证了什么

任务书 37.1 的质疑成立。原 case B 的顺序是：

1. 通过设置页写入 `baseDelayMs: 3000`；
2. 建立会话；
3. drop + 停 daemon；
4. 观察 attempt 序列，量两次之间的间隔。

设置**在 ladder 开始之前**就落盘了，所以这个序列无法区分两种实现：

* 每一级都重读策略（正确实现）；
* 开头读一次并缓存（错误实现）。

两者在 step 4 里给出同样的间隔。它是 `NEXT_LADDER_POLICY_APPLICATION`，不是
`MID_LADDER_POLICY_UPDATE`。

产品侧的实现确实逐级重读（`terminal-session-manager-reconnect.ts` 的 `policy: () =>
this.policies.get()`，每次 wait 都调），单元测试
`terminal-session-reconnect-mid-ladder-policy.test.ts` 也覆盖了。缺的是 **GUI 层**
的同一证明。

### 18.2 新增 case E：ladder 走到一半时改策略

顺序与 B 互补：

1. 写入 3 s 基；
2. 建立会话、drop、停 daemon；
3. **先采两个 attempt**（这是本次运行的对照：机器有多少抖动，两半都承担）；
4. ladder 仍在走时，通过设置页写 400 ms；
5. 再采两个 attempt；
6. 断言 `slowGap >= fastGap * 2`。

配置比是 7.5×，断言只要 2×——**比的是同一次运行内前后两段**，抖动在两边抵消，所以
一个缓存了 3 s 的实现不可能通过，而 WebDriver 的轮询粒度不足以造成 2× 的假象。

判定拆成两条，不再共用一个名字：

```
NEXT_LADDER_POLICY_APPLICATION = PASS   （case B）
MID_LADDER_POLICY_UPDATE       = 见 18.3
```

### 18.3 剩余 GUI 缺口的分类（任务书 37.6）

按任务书要求的六类逐项归类。数据来自 CI run `46528969683` 的三平台 artifacts 与本机
一次全量运行。

| 用例 | 缺口 | 分类 |
| --- | --- | --- |
| `e2e-03` | 原生文件选择器无法被 WebDriver 驱动 | **C** 脚手架（有替代路径，见 `sftp-transfer-queue`） |
| `e2e-04` | 无 OpenAI 兼容端点 | **D** 外部环境（不得消耗付费 key） |
| `e2e-04` | snippet 草稿由 `e2e-05` 端到端覆盖 | **E** 已被覆盖 |
| `e2e-06` | 文件对话框 / 高延迟链路 / 并发 UI 上传 | **C** + **E** |
| `r04` | 单实例单窗口，多窗口事件不可观测 | **A** 产品构造如此（非缺陷） |
| `r04` | `switchToWindow` 的多窗口选择 | **C** 脚手架 |
| `t11` | dock 未挂载 Select/Sheet/ContextMenu；Tab 顺序不可观测；非物理输入 | **C** |
| `ddq12` | split 比例在驱动下不可观测 | **C** |
| `rc-ssh-output-diagnosis` | 诊断型 spec，本身不是准入条件 | **F** |
| `rc-task05` | 被 `rc-task23` 覆盖（同契约、同平台、更强） | **E** |
| `rc-task23` | Windows 无法 drop 会话 | **已修**（TASK 35 的 `windows-process.mjs`） |
| `rc-task04` | Windows 无法发现进程 | **同上** |

**没有一条属于 B（产品缺陷）**。这不是说产品没有缺陷，而是说这些 NOT_RUN 的成因里没有
产品缺陷——把 C/D 记成 B 会让读者去查一个不存在的 bug。

### 18.4 `COVERED_ELSEWHERE` 的判据

任务书要求只有「同一契约、同平台、同 fingerprint、同级或更强证据」才能标覆盖。
`rc-task05` 与 `rc-task23` 的对照：

| 条件 | 结论 |
| --- | --- |
| 同一产品行为契约 | 是（断连→阶梯→恢复 / 耗尽） |
| 同一平台 | 是（两者都在三平台跑） |
| 同一源码 fingerprint | 是（同一次运行） |
| 同级或更强证据 | 是（`rc-task23` 有 attempt 级序列与新的三维度裁定） |

因此 `rc-task05` 的三个 PARTIAL 记 `COVERED_ELSEWHERE`，spec 本身**保留**
（任务书禁止靠删除 spec 提高通过率）。

### 18.5 本机与 CI 的一处差异（如实记录）

本机跑 `rc-task23` 时 A/D 通过，**B/C/E 都卡在「停 daemon 后进入 reconnecting」**。
同一个 spec 在同一 commit 的 CI 上（Linux job `142237476460`）：

```
✓ C — retry exhaustion stops the ladder and says so
```

所以：

* 没有为它放宽 60 s 等待或删掉断言；
* 没有把本地这次结果记成产品缺陷；
* case E 的结论仍然是 **NOT_RUN**，要等 CI 给出真实结果。

这也是新门禁的价值所在：它把「这次没跑成」和「这次跑失败了」分成两个 verdict，
而不是让一次环境性的超时把整份证据染红。

<!-- BEGIN GENERATED READINESS TABLE (scripts/render-readiness-matrix.mjs) -->

> 本表由 `docs/design/terminal-next/readiness-matrix.json` 生成，不要手改。
> `实现` 说的是源码里有什么，`判定` 说的是真机上观察到什么 —— 两列分开，
> 因为把前者读成后者正是 IMPLEMENTED 被当成 ACCEPTED 的方式。

| 编号 | 优先级 | 需要它的准入级 | 实现 | 证据等级 | 判定 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `GUI_EVIDENCE_FRESHNESS` | P0 | INTERNAL_RC<br>CORE_DAILY_DRIVER | DONE | source-assertion + real run | **PASS** | 证据必须带上本次 invocation 的 runId/invocationId；上一轮遗留的文件被判 MISSING 而不是 PASS |
| `GUI_CASE_ACCOUNTING` | P0 | INTERNAL_RC<br>CORE_DAILY_DRIVER | DONE | source-assertion + real run | **PASS** | 每个 spec 声明 EXPECTED_CASES；wdio 报告或 case ledger 的记录必须对得上，skipped 不算执行过 |
| `GUI_PROCESS_EXIT_INTEGRITY` | P0 | INTERNAL_RC<br>CORE_DAILY_DRIVER | DONE | source-assertion | **PASS** | 信号/超时/spawn 失败一律 FAIL，与「测试失败」分开标注 |
| `GUI_RESTART_LIFECYCLE` | P0 | INTERNAL_RC<br>CORE_DAILY_DRIVER | DONE | real run | **PASS** | 恢复拆成 runner 管理的 Stage A/B；旧 teardown 例外已删除，非零退出一律 FAIL |
| `DOM_RENDERER_READY` | P0 | INTERNAL_RC<br>CORE_DAILY_DRIVER<br>SIGNED_PUBLIC_RELEASE | DONE | unit + real WebView probe | **PASS** | DomRenderer 缺 row/selection 容器时判为不可绘制并替换 |
| `WEBGL_HEALTHY_PATH` | P0 | INTERNAL_RC<br>CORE_DAILY_DRIVER | DONE | unit | **PASS** | 只有 canvas 附着、context 存在且 isContextLost()=false 才是 READY；gl 缺失进入有界 INITIALIZING 后回退 |
| `WEBGL_FAILURE_FALLBACK` | P0 | INTERNAL_RC<br>CORE_DAILY_DRIVER | DONE | unit | **PASS** | 初始化失败走 WEBGL_FAILED → FALLING_BACK → DOM_READY，不是静默降级 |
| `CONTEXT_LOSS_RECOVERY` | P1 | INTERNAL_RC | DONE | unit | **PASS** | context loss 触发回退；陈旧 generation 的回调被忽略 |
| `RENDERER_OWNERSHIP` | P0 | INTERNAL_RC<br>CORE_DAILY_DRIVER | DONE | unit | **PASS** | DISPOSED 无出边；每次 transition 携带 generation |
| `RENDERER_RESOURCE_CLEANUP` | P1 | INTERNAL_RC | DONE | unit | **PASS** | dispose 后检查形状；已销毁的 terminal 不写 renderer |
| `WINDOWS_SESSION_DISCOVERY` | P0 | INTERNAL_RC<br>CORE_DAILY_DRIVER<br>SIGNED_PUBLIC_RELEASE | DONE | unit + real run | **PASS** | Windows 用 Win32_Process 找会话进程；run 46860125174 的 Windows GUI job 已真实通过 |
| `WINDOWS_GUI_SSH_MATRIX` | P0 | INTERNAL_RC<br>CORE_DAILY_DRIVER | DONE | real run | **PASS** | run 46860125174：Windows 的 rc-task23 五个 case 全 PASS（macOS/Linux 同） |
| `NEW_PROCESS_BOOTSTRAPPED` | P0 | INTERNAL_RC<br>CORE_DAILY_DRIVER | DONE | real binary | **PASS** | Stage A 正常退出由 runner 验证；Stage B 是新进程、新 WebDriver session，合同绑定 runId/profile/binary/source |
| `POST_RESTORE_SSH` | P0 | CORE_DAILY_DRIVER | DONE | real GUI + real SSH | **PASS** | run 46970828282：macOS/Windows/Linux 三平台 Stage A/B PASS，Stage B 新 session 显示恢复数据并连真实 SSH |
| `MID_LADDER_POLICY_UPDATE` | P1 | CORE_DAILY_DRIVER | DONE | unit + real GUI | **PASS** | run 46860125174 三平台 case E PASS；exact next delay 与 fixed budget 由假时钟单测证明 |
| `RUNTIME_PREFLIGHT_WIRED` | P1 | INTERNAL_RC<br>SIGNED_PUBLIC_RELEASE | DONE | source-assertion + runtime manifest read | **PASS** | profile 路径、build manifest、binary SHA-256 与 source fingerprint 在启动前一致；证据写入 provenance |
| `EVIDENCE_CURRENT_SOURCE_GATE` | P0 | SIGNED_PUBLIC_RELEASE | DONE | gate | **PASS** | run 46965578393 按 fingerprint 044155f1… 重采六份证据与 raw logs；qualification 门禁 6/6 passed |
| `GUI_SOAK_30MIN` | P1 | CORE_DAILY_DRIVER | DONE | real run | **PASS** | 三平台 30m PASS：macOS 1800796ms/447 cycles，Linux 1800396ms/511，Windows 1800325ms/343；5 phases 全 RAN |
| `GUI_SOAK_2H` | P2 | CORE_DAILY_DRIVER | DONE | real run | **PASS** | 三平台 120m PASS：macOS 7200067ms/1798 cycles，Linux 7200489ms/1956，Windows 7200396ms/1538；5 phases 全 RAN |
| `GUI_SOAK_8H` | P2 | SIGNED_PUBLIC_RELEASE | DONE | none | **NOT_RUN** | 8 小时超过 GitHub-hosted 6 小时上限，需要自托管长时 runner |
| `REQUIRED_CHECKS_AND_GUI_VERDICTS` | P0 | INTERNAL_RC<br>CORE_DAILY_DRIVER | DONE | real CI | **PASS** | PR #215 run 46970828209 / 46970828282：19/19 checks green；三平台 GUI 均 15 PASS / 7 PARTIAL / 0 FAIL |
| `RESTORE_FROM_USER_BACKUP` | P0 | CORE_DAILY_DRIVER | DONE | real GUI + SQLite + SSH | **PASS** | run 46970828282 三平台 PASS：备份→删除 Host/snippet→改 reconnect→GUI 恢复→Stage B 显示 Host、Snippet、策略并连 SSH |
| `SFTP_TWO_HOST_ISOLATION` | P0 | CORE_DAILY_DRIVER | DONE | real GUI + two real SFTP roots | **PASS** | run 46970828282 三平台 PASS：A 上传、B 下载、A/B/A 切换、双侧 SHA-256、关闭 A 后 B 仍可用 |
| `DDQ12_INTERACTION_DURING_OUTPUT` | P1 | CORE_DAILY_DRIVER | DONE | real GUI | **PASS** | run 46970828282 三平台 PASS：flood 期间 split、resize、键盘改变 split ratio；ratio gap 已关闭 |
| `GUI_GAP_CLASSIFICATION` | P1 | INTERNAL_RC<br>CORE_DAILY_DRIVER | DONE | structured evidence | **PASS** | 剩余 PARTIAL gap 均带 HARNESS_UNSUPPORTED / EXTERNAL_ENVIRONMENT / COVERED_ELSEWHERE / DIAGNOSTIC_ONLY 分类；无无原因 PARTIAL |
| `P0_P1_BLOCKER_POLICY` | P0 | INTERNAL_RC<br>CORE_DAILY_DRIVER<br>SIGNED_PUBLIC_RELEASE | DONE | gate | **PASS** | 准入级由 requiredFor + verdict 计算；PASS 不能带 blocker，非 PASS 必须写 blocker，不能用改名降低要求 |
| `INSTALLER_IDENTITY_CONSISTENCY` | P0 | SIGNED_PUBLIC_RELEASE | DONE | static gate | **NOT_RUN** | 版本/架构静态一致性已有门禁；真实 NSIS/DMG 身份与签名一致性未在正式产物上验证 |
| `RESET_TO_DEFAULT` | P1 | CORE_DAILY_DRIVER | DONE | real GUI macOS/Linux/Windows + true process restart + unit | **PASS** | 三平台真实 WebView 点击 Reset：双字段、单字段、未保存取消与 Stage A/B 真进程重启均 PASS；SQLite JSON 中两个键被删除，而不是写入 5/500 |
| `PRODUCTION_ARTIFACT_PROBES_ABSENT` | P0 | SIGNED_PUBLIC_RELEASE | DONE | gate | **PASS** | 生产 bundle 不含 gui-e2e probe 与 smoke 入口 |
| `WINDOWS_INSTALL_UPGRADE` | P0 | SIGNED_PUBLIC_RELEASE | DONE | gate + isolated run | **NOT_RUN** | 共享 runner 上按设计拒绝；需要一次性 Windows 账户或 VM |
| `SIGNED_RELEASE` | P0 | SIGNED_PUBLIC_RELEASE | BLOCKED_EXTERNAL | none | **NOT_RUN** | Apple notarization / Windows Authenticode / updater pubkey |
| `MANUAL_KEYBOARD_ACCEPTANCE` | P0 | CORE_DAILY_DRIVER<br>SIGNED_PUBLIC_RELEASE | N/A | none | **NOT_RUN** | 物理键盘重叠、中文 IME、dead key 只能真人键入 |
| `MANUAL_7DAY_ACCEPTANCE` | P0 | CORE_DAILY_DRIVER<br>SIGNED_PUBLIC_RELEASE | N/A | none | **NOT_RUN** | 七天真实日用 |

**准入级**

| 等级 | 结论 | 未通过项 |
| --- | --- | --- |
| INTERNAL_QA_READY | **READY** | — |
| INTERNAL_RC_READY | **READY** | — |
| CORE_DAILY_DRIVER_READY | **NOT_READY** | `MANUAL_KEYBOARD_ACCEPTANCE`, `MANUAL_7DAY_ACCEPTANCE` |
| SIGNED_PUBLIC_RELEASE_READY | **NOT_READY** | `GUI_SOAK_8H`, `INSTALLER_IDENTITY_CONSISTENCY`, `WINDOWS_INSTALL_UPGRADE`, `SIGNED_RELEASE`, `MANUAL_KEYBOARD_ACCEPTANCE`, `MANUAL_7DAY_ACCEPTANCE` |

<!-- END GENERATED READINESS TABLE -->

---

## 十九、Phase IV 最终指标（本轮）

### 19.1 门禁

| 项 | 数值 |
| --- | --- |
| 前端 | 359 文件 / 3280 项 |
| scripts + verify-install + fixtures | 1293 项（1284 通过 / 9 平台跳过） |
| Rust | `cargo check` 通过（`lib.rs` 新增一行 tracing） |
| source-size | 809 生产文件 |
| bundle budget | 669.04 / 672 KB（initial 131.44 / 240 KB） |
| typecheck / ESLint | 通过 |
| 证据门禁 integrity | 通过（6 份） |
| 证据门禁 qualification | **失败，7 项 STALE**（见 19.3） |

### 19.2 变异验证（本轮新增，共 11 处）

| 变异 | 结果 |
| --- | --- |
| teardown 忽略 `ALLOWS_PROCESS_RESTART` | 3 项红 |
| clean 分支忽略 case 计数 | 3 项红 |
| 忽略 evidence 身份 | 1 项红 |
| 缺失 evidence 当 PASS | 1 项红 |
| lifecycle 只要求 `restartRequested` | 1 项红 |
| skipped 当作已执行 | 1 项红 |
| 去掉 `passed > 0` | 1 项红 |
| 信号当作 clean | 1 项红 |
| `MISMATCH` 允许通过 | 1 项红 |
| 判据改回 `_rowContainer` | 3 项红 |
| `startup-recovery` 日志行移到恢复调用之前 | 1 项红 |

其中「skipped 当作已执行」第一次改完仍 17/17 全绿——因为 verdict 里另有一处
`counts.skipped === 0` 兜住了它，测试没有锁住真正起作用的那处。改成直接断言 `cases`
与 `problems` 之后才变红。

### 19.3 六份证据已 STALE

当前源码指纹 `ec4ef730…`，六份证据记录的是 `cf2a306a…`。这**不是**本轮引入的：
`packages/frontend/src` 与 `src-tauri/src` 在本轮之前就变过。

任务书 39.4 要求普通 PR 用 integrity、最终 RC 用 current-source。现状：

* `ci.yml` 的 Repository gates 跑 `--mode=integrity`：通过；
* `release.yml` 跑 `--mode=qualification`：会红；
* 本轮把 stale 的提示改为以 `STALE:` 开头，使它在一屏报错里可被搜索。

**重采属于 TASK 41.4 的冻结流程**，本轮没有做，因为源码还要改（Windows 验收可能带出
新的修复）。在源码定稿之前重采，只会再造一批 STALE。

### 19.4 本轮不做的

| 项 | 原因 |
| --- | --- |
| Stage B 的新 WebDriver session（TASK 36.3） | 需要 runner 两阶段编排，是独立工作量 |
| 30 分钟 / 2 小时 / 8 小时 soak | 需要真实 runner 时间，本地不适合 |
| Windows NSIS 真实升级 | 需要一次性 Windows 账户或 VM |
| 物理键盘 / IME / 七天日用 | 必须真人 |
| 签名与公证 | 外部身份 |
| 六份证据重采 | 等源码冻结 |

这些全部记在 `readiness-matrix.json` 的 `blockers` 里，不是散落在散文中的「以后再说」。

### 19.5 `POST_RESTORE_SSH` 的可行性结论（未实施）

TASK 36.3 要求重启后用新的 WebDriver session 打开 GUI。摸清后确认它**不需要改 wdio 内部**：

* runner 已经为每个 spec 起**独立的 `wdio run` 子进程**（`runSpecs`），每个 spec 有独立
  profile（`${home}-${caseId}`）；
* `restartApplication` 需要的三样东西（二进制路径、隔离 profile 环境、SIGTERM→SIGKILL
  的停止流程）在 runner 里都是现成的；
* 因此两阶段是：阶段 A 的 spec 关掉自己的 session 并退出 → runner 重启进程 →
  runner 为阶段 B 起第二个 `wdio run` → 合并两份证据。

真正的工作量在三处，都不在 wdio：

1. **spec 侧的阶段协议**：一个 spec 如何声明「我有 A/B 两段、B 需要 runner 先重启」；
2. **runner 侧编排**：识别该声明、在 A 之后调用 restart、把 B 的 invocationId 与 A 关联；
3. **证据合并**：两份 evidence 要能表达「同一个 runId 下的两个阶段」，而现在的
   `finalVerdict` 是单次的。

**没有在本轮做**，理由是它会在 CI 未绿时引入第三个变量：一次 GUI 全量运行约 12 分钟，
而两阶段编排改的是 runner 本身——`runSpecs` 的失败会让**所有** spec 一起红。先让
TASK 33 的新门禁在真实 CI 上稳定下来，再在同一套门禁上做两阶段。

---

## 二十、本地门禁与 CI 的一处已知差异（2026-12-02）

`scripts/verify-install/rc06-credential-crash-matrix.test.mjs` 在本机全红、在 CI 全绿。

实测本机错误：

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@tauri-apps/api'
  imported from packages/frontend/src/service/vault.ts
  at runWorker → npx tsx --tsconfig packages/frontend/tsconfig.json ...
```

原因不是产品也不是本轮改动：

* `@tauri-apps/api` 只存在于 `packages/frontend/node_modules`（pnpm 的严格隔离），
  仓库根 `node_modules/@tauri-apps` **不存在**；
* worker 以 `cwd: scripts/verify-install` 启动 `npx tsx`，Node 的解析从那里向上走到
  仓库根就停了，够不到 `packages/frontend/node_modules`；
* CI 的 `Repository gates` 里同一条测试是 **✔ RC06（2794 ms）**，所以这个差异在
  CI 的安装布局下不成立。

**本机去掉这一项后的门禁读数是可信的；把它当产品回归是误读。** 没有为它改代码——
改解析器会让这条测试在本机通过而掩盖真正想验证的排序与清理行为，而它在 CI 上是有效的。

这条记录的作用：下次有人在本机看到 RC06 四红，不必重新推导一遍。

### 20.1 后续：本机也转绿了，原因是依赖树

2026-12-02 重跑时 4/4 全过。当时的"本机解析够不到 `@tauri-apps/api`"是一个**损坏的
`node_modules`** 的表现，不是路径解析规则：

* 仓库根的 `node_modules/` 只剩 `.vite` 与 `.vitest-cache` 两个目录，`node_modules/.pnpm`
  **整个不存在**；
* `packages/frontend/node_modules/vitest` 之类的条目还在，但都是指向
  `node_modules/.pnpm/<hash>` 的**悬空符号链接**——`pnpm install --frozen-lockfile`
  重建后才恢复。

所以上一节记录的差异结论（"CI 通过、本机失败是安装布局不同"）**不成立**，正确的说法是
"本机依赖树损坏"。判据是 `ls node_modules/.pnpm`：一个包都不在就是坏了，不必去查解析器。

保留这一节而不是删掉上一节，是因为下一次遇到"某个测试只在本机红"时，正确的第一问是
"依赖树完整吗"，而不是"路径解析规则不同吗"。

---

## 二十一、Windows 恢复备份从来就不可能成功（2026-12-02，已修）

`rc-task04-restore` 在 `windows-latest` 上长期失败。上一轮把失败信息从步骤名改成真实
错误之后，Windows 报的是：

```
could not remove ...\terminal.db-wal: The process cannot access the file because it is
being used by another process. (os error 32)   (during: select the backup and confirm the restore)
```

`os error 32` 是 Rust `io::Error` 的措辞，所以这句来自产品代码，不是 harness：
`user_restore::remove_sidecars`。

### 21.1 根因

`tauri_plugin_sql` 的连接池在整个进程生命周期里一直开着，而恢复流程要在 COMMIT 前删掉
`terminal.db-wal` / `-shm` 再 rename 覆盖 `terminal.db`。两个平台对"删除被另一个句柄打开的
文件"这件事的处理不同，**而且两种结果都是错的**：

| 平台 | 行为 | 后果 |
| --- | --- | --- |
| Windows | `remove_file` 失败（共享冲突） | 恢复**从来不可能成功**，报 os error 32 |
| macOS / Linux | `unlink` 对已打开文件成功 | 恢复"通过"，但池里的连接仍在**被替换掉的 inode** 上；之后每次读写都落进没人会再读的文件 |

第二个更危险：它没有任何症状。macOS/Linux 的 GUI 套件一直是绿的。

### 21.2 修复

- `db_import::close_application_pool` 关闭插件池，带 30 秒预算；超时**报错**而不是绕过。
- `apply_restore` 在**复制任何东西之前**调用它。顺序也纠正了一处：`checkpoint` 只是截断
  WAL，不是释放——活着的池下次写入会重新打开它，所以"先关池再 checkpoint"才是真正的
  quiesce。
- quiesce 以参数传入 `apply_restore`，不是在里面直接拿 `AppHandle`：测试要能观察"释放发生在
  替换之前"，只有调用方控制得住这个时机。
- 前端：池关掉后缓存 `Database` 句柄属于那个池，之后的查询全部失败。恢复**成功之后**调用
  `forgetCachedConnection()` 丢掉它，下次 `getDb()` 重新 load。放在命令返回之后，因为恢复
  可以被拒绝，而一个没发生的恢复不该让正在跑的应用失去连接。

### 21.3 变异验证

| 变异 | 结果 |
| --- | --- |
| 删掉 `quiesce.await?` | `a_restore_releases_the_live_pool_before_it_swaps` 变红 |
| 把 `forgetCachedConnection()` 移到 `invoke` 之前 | 前端两条都变红 |

第二条变异对应的正是"先丢连接再恢复"这个错法——它会让一次被拒绝的恢复也毁掉正在跑的
应用的连接。

### 21.4 这一条说明了什么

`PARTIAL` / `FAIL` 之外还有第三种状态：**"绿了但产品是坏的"**。macOS 和 Linux 的恢复测试
一直通过，原因不是恢复正确，而是 POSIX 允许代码做一件 Windows 不允许的事，而且做完之后
静默地留下一个悬空连接。判据是"删掉被占用的文件之后，原持有者还能读到什么"，不是
"删除调用有没有报错"。

### 21.5 真实 runner 结果（run 46840507074，`93842281`）

Windows GUI E2E **pass**，这是这条用例第一次在 Windows 上通过。证据：

```
verdict: PASS
lifecycle: {"restartRequested": true, "oldProcessExited": true,
            "oldPids": [7848, 3980, 8532, 3212, 7316, 1992, 6424],
            "newProcessStarted": true, "newPid": 7768, "newProcessBootstraped": true}
```

七个旧进程全部退出、新进程启动并完成 bootstrap，整条链路都走产品自己的 UI：
`New Host` 对话框建主机 → Data 页签备份 → 卡片菜单删除（确认框文案完整）→ 恢复 → 重启 → 读回。

同一轮 Linux 也是 `EXPECTED_TEARDOWN`（它一直能过，因为 POSIX 允许 unlink 打开的文件）。
这正好印证 21.1 的表：**Linux 的绿不构成产品正确的证据，Windows 的绿才构成。**

### 21.6 顺带发现的 harness flake：`[role="tablist"]` 不是 Settings 的判据

同一轮 Linux 上 `e2e-05-snippet-workflow` 失败，报 `no Extensions tab in Settings`。诊断
证据里写着 `{"tabs":["ConnectedLocal"],"url":"/settings"}` —— 在 `/settings` 上读到的是
**终端会话标签**。

根因：终端标签栏（`layout/tabs.tsx`）常驻且就是 `[role="tablist"]`，所以

```js
await browser.$('[role="tablist"]').waitForExist({ timeout: 20_000 })
```

在 `goTo('/settings')` 之后约 400 ms 就满足了，那时 Settings 的懒加载 chunk 还没到。
下一行扫 `[role="tab"]` 读到的是打开的会话。**等待条件等的不是它下一行要用的东西。**

修复：`extensionsTabIndex()` 直接等"有一个 tab 的文案匹配 `/extension/i`"，也就是下一行
真正要用的那个元素。两处调用点都换掉。

`rc-task23` 里有一处同样写法的 `[role="tablist"]` 等待，**不改** —— 那里等的是终端路由
挂载、并明确依赖标签栏常驻（它的注释就是这么写的），换掉反而是错的。

---

## 二十二、门禁把诚实标签判红（2026-12-02，已修）

Linux GUI run `46847124384` 红在两条，都不是产品的错，是**门禁自己的**错。

### 22.1 读错了字段：`t09` 的 `notes` 在顶层

`t09-refresh-hit-test` 写证据的方式是：

```js
await writeEvidence(CASE, {
  verdict: value,
  notes: notes.join('\n'),          // 顶层字符串
  extra: { measurements, notRunCount },
})
```

而 `gui-e2e-verdict.mjs` 的 PARTIAL 守卫读的是 `evidence.extra.notes`（数组）。`extra.notes`
是 `undefined`，于是判「声称 PARTIAL 却没有声明 gap」——而 `NOT_RUN: the refresh button never
rendered at 300 px` 就写在同一份文档的顶层。**隔了一个字段。**

上一轮为这件事写的测试喂的是 `extra.notes`：测的是假设的形状，不是 spec 实际写的形状，
所以它是绿的。这一轮补的测试直接从实测文档里抄。

### 22.2 把环境性的 NOT_RUN 判成了失败：`ddq08`

`ddq08-phased-soak` 需要编译进只读 GUI 探针（`VITE_TERMINAL_GUI_E2E`）。release 构建没有它，
spec 什么都测不到，于是诚实地记 `NOT_RUN`，并在 `extra.note` 写明
`the read-only GUI probe is absent`。守卫只接受 PASS/PARTIAL，把这个标签判成了 FAIL。

这比「少一条测试」严重：**把诚实标签判红，下一个人的选择是删掉这条 spec 或伪造通过。**

### 22.3 现在的规则

| verdict | 终态 | 附加要求 |
| --- | --- | --- |
| PASS / OK / SUCCESS | PASS | — |
| PARTIAL | PARTIAL | 必须声明 gap（三种形态之一） |
| NOT_RUN | NOT_RUN | 必须说明环境缺什么 |
| FAIL / MISSING / UNKNOWN | FAIL | — |

`MISSING` 和 `UNKNOWN` 仍然判红：**没有证据不等于诚实的缺口**，这两者说的是
「不知道有没有跑」，不是「跑不了」。

### 22.4 验证

| 变异 | 结果 |
| --- | --- |
| 不接受顶层 `notes` 字符串 | `t09` 那条测试变红 |
| `declaredNotRun = false` | NOT_RUN 三条测试变红 |

用真实 Linux 证据重放：`t09 → PARTIAL`、`ddq08 → NOT_RUN`，`problems` 均为空。
脚本测试 1035 项 / 1031 通过 / 0 失败（4 项平台跳过）。

### 22.5 这一条和上一条是同一个教训的两面

TASK 33 写的门禁在第一次真实多平台运行时，暴露的两个缺陷都来自**我在一处假设了形状**：
假设 gap 在 `extra.gaps`、假设 verdict 只有 PASS 和 PARTIAL。真实的仓库同时存在三种 gap 形态
和四种 verdict。门禁比产品更容易犯这个错——产品跑错会有人立刻发现，门禁跑错只会让红灯
指向错误的地方。

### 22.6 真实 CI 复验（run 46851209268，`7d284c0c`）

Linux GUI E2E **success**，三条都确认：

| spec | 上一轮（`2b3ff60f`） | 这一轮（`7d284c0c`） |
| --- | --- | --- |
| `e2e-05-snippet-workflow` | FAIL `no Extensions tab` | **PASSED**（tablist 修复） |
| `t09-refresh-hit-test` | FAIL 声称 PARTIAL 未声明 gap | **PASSED**（顶层 notes 被读到） |
| `ddq08-phased-soak` | FAIL `verdict is NOT_RUN` | 通过（NOT_RUN 被接受为诚实结果） |

这一轮的失败列表里只剩九条 `PARTIAL — declared gap`，全部是事先声明的环境性缺口
（无 model endpoint、无 sshd 等），没有一条 FAIL。

**这三条合起来说明一件事**：上一轮 Linux 的红不是产品回归，而是门禁在判真实的仓库形态时
读错了两个字段。修的是门禁，不是产品。

### 22.7 最终 CI 状态

| 轮次 | 结果 |
| --- | --- |
| `7d284c0c` — CI workflow | **success**（完整通过） |
| `7d284c0c` — Native GUI E2E | macOS **success**、Linux **success**、Windows **cancelled**（被下一次推送中断） |
| `866d8f38` — CI workflow | macOS 的两个 job **cancelled**，其余 13 项全 success |

`866d8f38` 的两个 macOS 取消不是代码问题，记录里写得很清楚：

```
conclusion: cancelled
runner_id: 0
steps: []          ← 一个步骤都没跑过
```

`runner_id: 0` 加空 `steps` 意味着 macOS runner 从未分配；两个 job 在同一秒（10:09:35 /
10:09:38）被取消，是平台侧的可用性或配额事件。

**结论要说准**：门禁的三处修复（tablist 等待、顶层 notes、诚实 NOT_RUN）在 Linux 与 macOS
上都有真实成功记录；Windows 的 GUI 只在本轮之前的历史 run 里通过过
（见 21.5，那是产品修复的直接证据）。`866d8f38` 这一轮的 Windows 没有返回结果。

`866d8f38` 是纯文档提交，代码与 `7d284c0c` 完全相同 —— CI 那一轮的 success 已经覆盖了它。
