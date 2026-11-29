# DDQ14 — 可安全日用的 RC 构建

**判定：门禁补齐（三处），构建流程文档化。签名/公证仍 `BLOCKED_EXTERNAL`。**

---

## 这一轮补的三道门禁

### ① 开发者绝对路径（新增，此前完全没有）

审计：**没有任何门禁扫描生产 bundle 或二进制中的开发者绝对路径**。

那些字符串通过日常代码进入产物——`console.log` 一个解析后的路径、错误消息引用临时
目录——一旦发布就泄露了构建者的账户名。

`scripts/check-no-absolute-paths.mjs` 扫 `dist/`（vite 实际写入的目录）与可选二进制：

| 模式 | 说明 |
| --- | --- |
| `/Users/<name>/` | macOS；`<name>` 是真实账户段，裸 `/Users/` 不算 |
| `/home/<name>/` | Linux |
| `C:\Users\<name>\` | Windows，两种分隔符 |

**允许列表刻意很窄**，且是显式的：`/Users/runner/`、`/home/runner/`、`/Users/Shared/`
等。runner 的账户名不是一个人，而 runner 上构建的产物合法地会在构建期堆栈里提到它。

**目录不存在时退出 2**，不是通过——与上一轮修的那条 Vault 门禁同一个理由。

8 条测试：干净通过、三种平台各自失败、runner 账户不触发、裸前缀不触发、二进制被扫、
目录缺失退出 2。**在真实 `dist/` 上跑过：114 个文件 clean。**

### ② `check-gui-e2e-profile-isolation.mjs` 接进 CI

审计：这个脚本**从未被任何 workflow 执行**，全仓唯一引用是 `paths:` 触发列表。

它的断言是实质的：用 harness 自己的环境构建器启动真实二进制，然后**问运行中的进程**
把数据库放在哪。Windows 上 `HOME` 单独不够（Tauri 读
`USERPROFILE`/`APPDATA`/`LOCALAPPDATA`），这正是它挡的那种情况。

接在 **macOS GUI E2E job** 的 `run-gui-e2e.mjs` 之后——那是唯一有
`--features gui-e2e` 二进制的 job；`Driver isolation gate` 刻意不构建应用。

本地实跑：**7/7 assertions passed**。

### ③ 版本一致性（新增）

审计：`packages/frontend/package.json` 仍停在 `0.0.1-dev.1`，落后一个版本，无门禁发现。
实测 `packages/team-server/package.json` 也一样。

`release.yml` 校验三个地方（根 `package.json`、`tauri.conf.json`、`Cargo.toml`），
而 workspace 的两个包没人看。

**为什么 RC 阶段必须管这个**：安装包文件名、bundle 的版本字段、updater 的 manifest
分别来自其中不同的几个。用户报「我是 0.0.1-dev.1」而那个包实际被打进 `-dev.2` 的
安装包时，那个数字帮不了任何人。

2 条测试：五个来源版本一致、版本是可比较的形状。**先红后绿**——红时的报错精确指出了
两个落后的文件：

```
these files disagree with package.json (0.0.1-dev.2):
  packages/frontend/package.json=0.0.1-dev.1,
  packages/team-server/package.json=0.0.1-dev.1
```

---

## RC 构建流程（此前不存在）

审计：`grep -rl "RC build\|内部 RC\|rc-build"` 无结果，`package.json` 里也没有 rc 相关
脚本。本文件补上。

### 三档构建的区别

| | 开发构建 | 内部 RC | 公开发行 |
| --- | --- | --- | --- |
| 命令 | `pnpm tauri dev` / `pnpm tauri build` | **同 `pnpm tauri build`** | `release.yml` |
| E2E 探针 | dev 有（`VITE_TERMINAL_GUI_E2E` 只在 harness 里设） | **无** | 无 |
| 测试 IPC | 有（20 个 command 无条件注册） | **有**（见下方限制） | 有 |
| OS 签名 | 无 | **无** | 需要，当前 `BLOCKED_EXTERNAL` |
| 用途 | 开发 | 七天试用 | 发布 |

**「内部 RC」不是一个独立构建**：它就是 `pnpm tauri build` 的产物。这一点必须写清楚，
因为把「RC」当成一个需要另写脚本的东西，会让人以为它有额外的验证。

### 产物身份（当前状态，如实记录）

| 项 | 值 |
| --- | --- |
| `productName` | `Termius` |
| `identifier` | `com.baicie.termius` |
| 安装包资产名 | `Terminal_<version>_<platform>` |
| 应用包名 | `Termius.app`，DMG 卷名 `Termius` |
| Vault 位置 | `dirs::config_dir()/terminal/vault.json`（**不在** identifier 目录下） |
| 数据库/备份/锁 | `app_config_dir()/com.baicie.termius/` |

**资产名与应用名不一致，且两者都是第三方商业 SSH 客户端的名字。** 这是身份迁移项
（早已记录为 T1–T12 NOT_RUN），本轮**没有**改动 identifier——改名会让现有用户的
数据目录被当成不存在。

### 生成一个可试用构建的步骤

```bash
git checkout <rc-sha>            # 记录这个 SHA，试用期间所有反馈都对应它
pnpm install --frozen-lockfile
pnpm tauri build                 # 产出 dmg / nsis / deb+appimage
shasum -a 256 <每个安装包>        # 与安装包一起记入构建说明
```

**不要**用 `--features gui-e2e` 构建试用包：那会把 WebDriver 服务编进二进制。

---

## 仍然缺失（本轮未做）

| 项 | 为什么没做 |
| --- | --- |
| ~~20 个测试 command 在 release 二进制里~~ | **已修**（见下） |
| `unsigned-qa` 模式无法产出安装包 | `release.yml` 无条件传 `TAURI_SIGNING_PRIVATE_KEY`，而 `judgeRelease` 在 unsigned+密钥时报错。需要改 workflow，本轮没动发布链路。 |
| 安装包资产名与 productName 不一致 | 身份迁移项，改名有数据目录风险，需要单独决策 |
| `docs/verification/` 有 7 个文件含开发者绝对路径 | **历史证据，不改**——改它就是改写测量记录。应在新一轮证据采集时自然消失。 |
| 正式签名 / 公证 / updater 密钥 | `BLOCKED_EXTERNAL`，缺 Apple Developer ID、Windows Authenticode、生产密钥 |

---

## `TERMINAL_SMOKE` —— 已修并合并（PR #186 → `db3e875`）

**CI 19/19 全绿**，包括上一轮全部失败的三个平台 Tauri build。安装链
（`verify-install-macos.sh`）在三个平台上真实启动了应用——那比源码层门禁更强。



审计的原话：`TERMINAL_SMOKE=1` 能让**生产二进制**进入测试模式并**以自己的权限写任意
路径文件**。

第一次尝试（PR #184）因为 CI 三个平台的安装链失败而关闭。**根因在第二次找到，而且
第一次的"本地无法复现"是方法错误**：

我用裸 `cargo build --release` 验证，那个构建**不含 `custom-protocol`**，前端根本没
嵌入，所以它从来不建数据库——main 的二进制也一样。我把这个环境假象当成了"无法验证"。

用 `cargo build --release --features custom-protocol` 重做二分：

| 改动 | DB 是否创建 |
| --- | --- |
| main 的 lib.rs + 空 feature | ✅ `session-created` |
| 只门控 20 个命令 | ❌ 停在 `main.tsx evaluated` |
| 门控 + **前端也门控** | ✅ `session-created` |

**根因在两侧。** `terminal-bootstrap-default-dependencies.ts` 的五个 loader 是静态
import、每次启动都调用，与 `VITE_TERMINAL_SMOKE_BUILD` 无关。命令没了，那些 invoke
就失败，bootstrap 再也走不完。`loadSmokeRoot` 等 root 早就有守卫，**config 没有**。

现在两侧都有守卫，生产二进制启动正常（实测 `terminal.db` 创建、走到 `session-created`）。

**教训**：验证一个构建行为，必须用 CI 实际使用的那种构建方式。裸 `cargo build` 与
`pnpm tauri build` 不是同一个产物。
