# Terminal Project - Agent 指南

## 项目概述

这是一个基于 **Tauri 的终端应用程序**，提供 SSH/SFTP 连接功能，带有现代化的 UI。它结合了 React 前端和 Rust 后端。

### 技术栈

| 层级       | 技术                      |
| ---------- | ------------------------- |
| 前端框架   | React 19 + TypeScript     |
| 构建工具   | Vite 8.x                  |
| **UI 库**  | **shadcn/ui + Tailwind**  |
| 终端模拟器 | xterm.js                  |
| 状态管理   | Zustand                   |
| 样式       | Tailwind CSS + Sass       |
| 国际化     | i18next (en, fr, cn)      |
| 后端       | Tauri 2.x (Rust)          |
| SSH/SFTP   | russh                     |
| 数据库     | SQLite (tauri-plugin-sql) |

---

## AI助手使用规范

### 语言要求

- **所有回复都使用中文**：在与用户交互时，始终使用中文进行回复和说明

## 项目文档索引

> **重要**: 开始任何开发工作前，请先查阅相关文档

| 文档                           | 用途                                  | 何时查阅           |
| ------------------------------ | ------------------------------------- | ------------------ |
| **docs/project.md**            | 完整项目结构、实现状态、数据库结构    | 每次开发前必读     |
| **docs/design/terminal-next/README.md** | Terminal Next 唯一产品/架构/UX/安全/验收设计入口 | Terminal Next 设计或实现前必读 |
| **docs/issue.md**              | 所有已知问题、BUG、待修复项           | 解决问题时查阅     |
| **docs/design.md**             | 产品设计、功能规划、优先级            | 新功能设计时查阅   |
| **docs/todo.md**               | 开发待办事项清单                      | 规划开发任务时查阅 |
| **docs/xterm.md**              | xterm.js 完整 API 文档与插件指南      | 终端开发时必读     |
| **docs/ui/**                   | UI/功能规格与界面描述（便于 AI 阅读） | 实现或还原 UI 时   |
| **docs/shadcn-components.md**  | shadcn/ui 全部组件索引与用法说明      | 查阅组件选型与用法 |
| **docs/build-optimization.md** | 构建体积分析与优化指南                | 优化打包时查阅     |
| **docs/release/**             | 发布与证据规则（`workflow-rules.md`，必读）、CI 审计、三级发布模式、签名密钥、Release 操作指南（Nightly 通道已移除）、最近一次 CI 报告 | 改动发布链路或源码指纹路径时必读 |
| **docs/phase9-5/**            | Phase 9.5 交付：Phase 9.4.2 归档、PR #6/#7 集成方案、真实 dev.1→dev.2 与 dev.1→当前源码升级 E2E、双版本 harness、corrupt/read-only/restart/backup 故障恢复、独立 worker 真实 crash 矩阵与恢复重试、进程树 quiescence、隔离卷 ENOSPC、签名与身份迁移阻塞项 | 接手升级、数据完整性或发布准备时必读 |
| **docs/phase9-4/**            | Phase 9.4 / 9.4.1 / 9.4.2 交付：macOS 远程冷启动 300 次压力统计（F 轮 298/300）、8 秒 fallback deadline 错传、跨样本 journal 污染、恢复仲裁状态机与分段 trace、provenance fail-closed、RSA 威胁模型、安装升级与身份迁移前置、RC 判定 | 接手冷启动、恢复仲裁或 RC 收尾时必读 |
| **docs/phase9-3/**            | Phase 9.3 / 9.3.1 交付：bootstrap 配置探测饥饿（#166）、ENOTEMPTY 竞态（#167）、证据重采（#168）、REMOTE 旧密文与 REST BigInt（#169/#170）、yanked 扫描完整性、前端依赖 25→0、冷启动 20% 失败率量化 | 接手启动链路、同步或证据采集链时必读 |
| **docs/phase9-2/**            | Phase 9.2 交付：同步冲突五处 P0 根因、双客户端真实 PG 端到端、依赖安全整改台账、证据门禁、身份迁移方案、最终报告（PASS/FAIL/NOT_RUN 分列） | 接手同步、安全或验收证据相关工作时必读 |
| **AGENTS.md**                  | 本文件 - Agent 使用指南               | 初次接手项目时阅读 |

> Terminal Next 的当前产品/架构/UX/安全/验收规范以 [`docs/design/terminal-next/README.md`](docs/design/terminal-next/README.md) 及其编号文件为准。本文后面的 Phase/Release 数字是带日期的历史快照；不要用其中旧的源码文件计数、旧证据 SHA 或旧权限审计替代当前 `main` 和对应证据文件。历史设计草稿已移入 `docs/design/terminal-next/archive/legacy-drafts/`。

---

## 项目结构概览

```
terminal/
├── packages/
│   ├── frontend/                 # React + TypeScript 前端
│   └── team-server/              # NestJS + Prisma 团队服务端
├── src-tauri/                    # 后端源代码 (Rust)
├── scripts/                      # 发布门禁脚本
└── docs/                         # 项目文档
    ├── project.md                 # 项目文档索引 (你在这里)
    ├── issue.md                   # 问题追踪
    ├── design.md                  # 设计文档
    ├── todo.md                    # 待办事项
    ├── build-optimization.md       # 构建优化指南
    ├── shadcn-components.md        # shadcn/ui 全部组件索引
    └── ui/                        # UI/功能规格（便于 AI 阅读实现 UI）
```

### 前端 `packages/frontend/src/` 结构

```
src/
├── view/                         # 页面组件
│   ├── hosts/                   # 主机列表视图
│   ├── sftp/                    # SFTP 视图
│   ├── vaults/                  # 保险库视图
│   ├── keychain/                # 密钥管理视图
│   ├── port-forward/            # 端口转发视图
│   ├── snippets/                # 代码片段视图
│   ├── known-hosts/             # 已知主机视图
│   ├── app-logs/                # 日志视图
│   ├── settings/                # 设置视图
│   └── teams/                   # 团队视图
├── features/terminal/           # xterm、终端容器、会话服务与类型
├── components/                    # 可复用组件
│   ├── ui/                       # 基础 UI 组件
│   ├── app-sidebar/              # 左侧导航栏
│   ├── top-toolbar/              # 顶部工具栏
│   ├── view-container/           # 视图容器组件
│   ├── host-list/                # 主机列表
│   ├── command-history/          # 命令历史
│   ├── snippet-manager/          # Snippet 管理
│   ├── port-forward/             # 端口转发
│   ├── split-pane/              # 分屏组件
│   ├── workspace-switcher/       # 工作区切换器
│   └── settings-dialog/           # 设置对话框
├── store/                        # Zustand 状态管理
├── service/                      # 业务服务 (SSH, 数据库等)
├── hooks/                        # 自定义 React Hooks
├── utils/                        # 工具函数
├── locales/                      # 国际化 (en/fr/cn)
├── router/                       # React Router 路由配置
└── layout/                       # 布局组件 (主布局、标签页等)
```

### 后端 `src-tauri/` 结构

```
src-tauri/
├── src/
│   ├── main.rs                   # 二进制入口
│   ├── lib.rs                    # 库入口 (命令注册)
│   ├── commands.rs               # Tauri 会话命令
│   ├── session/                  # SSH / 本地 PTY / 会话管理
│   ├── sftp.rs                   # SFTP
│   ├── serial.rs                 # 串口
│   └── port_forward.rs           # 端口转发
├── Cargo.toml                     # Rust 依赖
├── tauri.conf.json               # Tauri 配置
└── capabilities/                  # 权限配置
```

---

## Agent 工作规范

### 文档更新规则

完成任何开发工作后，**必须**按以下规则更新相关文档：

#### 1. 完成新功能时

1. 更新 `docs/project.md` 中的"实现状态"部分
2. 如果有遗留问题，创建或更新 `docs/issue.md` 条目
3. 检查 `docs/todo.md` 中对应项是否完成

#### 2. 修复 BUG 时

1. 在 `docs/issue.md` 中标记问题为"已修复"
2. 记录修复方案和日期

#### 3. 添加新待办事项时

1. 在 `docs/todo.md` 中添加新条目
2. 在 `docs/issue.md` 中创建详细说明（如果需要）

### 分支与工作区清理

> **强制要求**：用完的分支、工作区和临时产物必须清理，不得留在本地或远端。
> 本项目按 phase 开分支（`feat/phase9-x-*`、`feat/phase10-*`），残留的已合并分支会让
> `git branch`、PR 列表和「基于哪条分支继续」持续混乱。

#### 1. PR 合并后必须删除分支

1. **先确认已合并**：`git branch --merged main`，或 `gh pr list --head <branch>` 显示 `MERGED`
2. **本地与远端都要删**：

   ```bash
   git branch -d <branch>
   git push origin --delete <branch>
   ```

3. **仍有 OPEN PR 的分支不得删除**（删除远端分支不可逆，只对已确认合并的分支执行）
4. **stacked PR：删除 base 分支会连带关闭下游 PR，且无法重开。** 若 PR B 的 base 是 PR A 的分支，合并 A 时：

   ```bash
   gh pr merge A --squash            # 不要加 --delete-branch
   ```

   A 合并后先把 `main` 合进 B 的分支、把 B 的 base 改成 `main`，再合 B；分支在所有下游 PR 处理完之后才删。2026-11-14 合并 TN-SFTP-01（#47）时加了 `--delete-branch`，
   base 分支消失导致 #48 被 GitHub 自动 `CLOSED`，而 `gh pr reopen` 与 `--base main` 都因 base 不存在被拒——只能新建 PR 承载同一份内容（#50）。**这个错误没有技术补救，只有重开 PR 的成本。**
5. 只合并了部分提交、或 PR 被关闭但未合并（`CLOSED`）的分支，先确认没有未合并提交，再按同样流程处理

#### 2. 定期清理

- `git fetch --prune`：清理远端已删除分支的本地跟踪引用
- `git worktree list`：检查是否有遗留 worktree；Agent 为隔离任务创建的临时 worktree，任务结束即删除
- `git branch -vv`：上游显示 `[gone]` 的分支即为远端已删除，应一并清理

#### 3. 临时产物

- 调试脚本、抓包、日志、临时数据库与一次性输出**不得提交**；提交前用 `git status` 复核，只保留本次改动真正涉及的文件
- 正式验收证据不属于临时产物：按发布规则提交到 `docs/verification/`，不得随意删除或手工改写
- 清理前先看目标内容（例如 `git status`、`ls`），不做 `git clean -xdf` 这类会连带删除未跟踪工作文件的批量操作

### 文档标记说明

| 标记 | 含义            | 示例                                 |
| ---- | --------------- | ------------------------------------ |
| ✅   | 已完成          | SSH 连接 ✅ 已实现                   |
| ⚠️   | 部分实现        | SSH 密钥认证 ⚠️ 前端完成，后端未实现 |
| 🔴   | 未实现/严重问题 | SFTP 后端 🔴 未实现                  |
| 📋   | 待开发/计划中   | Agent 转发 📋 待开发                 |
| 🔄   | 进行中          | 正在修复...                          |
| ❌   | 已废弃/不可用   | ❌ 不推荐使用                        |

### 状态徽章

| 徽章 | 含义             |
| ---- | ---------------- |
| ✅   | 功能已完成       |
| 🟡   | 部分完成或警告   |
| 🔴   | 严重问题或未实现 |
| 📋   | 待开发           |

---

## 关键约定

### UI 组件规范 (shadcn/ui)

> **强制要求**: 所有 UI 组件必须使用 shadcn/ui，禁止使用 Ant Design 或其他 UI 库。

#### 使用流程

1. **添加组件**: 使用 `pnpm dlx shadcn@latest add <component>` 添加组件
2. **复用现有**: 优先使用 shadcn/ui 已安装组件，而非自定义实现
3. **组件组合**: 使用 shadcn/ui 组件组合构建复杂 UI
4. **查阅文档**: 详细用法见 `docs/shadcn-components.md`，或执行 `pnpm dlx shadcn@latest docs <component>` 查看组件文档

#### 组件选择参考

| 需求       | 使用组件                                            |
| ---------- | --------------------------------------------------- |
| 按钮       | `Button`                                            |
| 表单输入   | `Input`, `Select`, `Switch`, `Checkbox`, `Textarea` |
| 数据展示   | `Table`, `Card`, `Badge`, `Avatar`                  |
| 导航       | `Tabs`, `Breadcrumb`, `Pagination`                  |
| 模态框     | `Dialog`                                            |
| 侧边栏面板 | `Sheet`                                             |
| 确认对话框 | `AlertDialog`                                       |
| 消息提示   | `sonner` (toast)                                    |
| 加载占位   | `Skeleton`                                          |
| 分割线     | `Separator`                                         |

#### 组件优先级规范（强制）

> **禁止使用原生 HTML 表单元素**，所有 UI 必须使用 shadcn/ui 组件。

**正确示例：**

```tsx
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Label } from '@/components/ui/label'
;<Select value={form.type} onValueChange={v => setForm({ type: v })}>
  <Label htmlFor="type">Type</Label>
  <SelectTrigger id="type">
    <SelectValue placeholder="Select type" />
  </SelectTrigger>
  <SelectContent>
    <SelectItem value="a">Option A</SelectItem>
    <SelectItem value="b">Option B</SelectItem>
  </SelectContent>
</Select>
```

**错误示例（严格禁止）：**

```tsx
// ❌ 禁止：原生 <select>
<select value={form.type} onChange={(e) => setForm({ type: e.target.value })}>
  <option value="a">Option A</option>
  <option value="b">Option B</option>
</select>

// ❌ 禁止：原生 <input type="checkbox/radio">
<input type="checkbox" checked={form.enabled} onChange={(e) => ...} />

// ❌ 禁止：原生 <textarea>
<textarea value={form.content} onChange={(e) => ...} />
```

**表单控件对应关系：**

| 需求          | 使用组件                                |
| ------------- | --------------------------------------- |
| 下拉选择      | `Select`                                |
| 多行文本输入  | `Textarea`                              |
| 布尔开关      | `Switch`（设置类）或 `Checkbox`（表单） |
| 单选/多选列表 | `RadioGroup` / `Checkbox`               |
| 搜索式下拉    | `Command` + `Combobox` 模式             |

**其他禁止项：**

| 需求         | 错误写法                          | 正确写法          |
| ------------ | --------------------------------- | ----------------- |
| 标签         | `<label>` 原生标签                | `Label` 组件      |
| 输入框按钮组 | 原生 `div` + `position: absolute` | `InputGroup` 组件 |
| 分割线       | `<hr>` 或 `border-t` div          | `Separator` 组件  |

#### 样式规范

- 使用 `className` 进行布局，**禁止覆盖组件颜色**
- 使用语义化颜色：`bg-primary`, `text-muted-foreground` 等
- 使用 `cn()` 处理条件类名
- 使用 `gap-*` 替代 `space-y-*` / `space-x-*`
- 尺寸相同时使用 `size-*` 而非 `w-* h-*`

#### 图标规范

- 项目使用 `lucide-react` 图标库
- 图标置于 Button 内时使用 `data-icon="inline-start"` / `data-icon="inline-end"`
- 图标作为独立元素时不设置尺寸类，组件会自动处理

### 前端 (React/TypeScript)

1. **路径别名**: 使用 `@/` 作为从 `src/` 目录导入的前缀

   ```typescript
   import { useTerminal } from '@/hooks/use-terminal'
   import { AppStore } from '@/store/app'
   ```

2. **状态管理**: 使用 Zustand store，按 selector 订阅所需状态

   ```typescript
   const count = useAppStore(state => state.count)
   const increment = useAppStore(state => state.increment)
   ```

3. **国际化**: 使用 `react-i18next` 进行国际化

   ```typescript
   const { t } = useTranslation();
   return <div>{t('common.save')}</div>;
   ```

5. **样式**: 使用 Tailwind CSS 工具类，配合 shadcn/ui 组件使用

### 后端 (Rust)

1. **Tauri 命令**: 使用 `#[tauri::command]` 将 Rust 函数暴露给前端

2. **异步**: 使用 `tokio` 进行异步运行时

3. **错误处理**: 使用 `anyhow` 进行错误处理

---

## 跨平台兼容性规范

> ⚠️ **重要**: 本项目需要同时支持 macOS、Windows 和 Linux。开发任何新功能时，**必须**考虑跨平台兼容性。

### 平台检测

项目已在 `vite.config.ts` 中定义了平台检测常量：

```typescript
// 在前端代码中使用
IS_MACOS // macOS
IS_WINDOWS // Windows
IS_LINUX // Linux

// 示例
if (IS_MACOS) {
  // macOS 特定代码
} else if (IS_WINDOWS) {
  // Windows 特定代码
}
```

### Rust 后端跨平台

#### 1. Unix 特定代码必须使用条件编译

```rust
#[cfg(unix)]
{
    // Unix 特定代码 (macOS, Linux)
    use std::os::unix::net::UnixStream;
}

#[cfg(windows)]
{
    // Windows 特定代码
    use std::os::windows::net::TcpStream;
}
```

#### 2. 常见平台差异处理

| 功能             | macOS/Linux                      | Windows                    |
| ---------------- | -------------------------------- | -------------------------- |
| SSH Agent Socket | `SSH_AUTH_SOCK` Unix socket | OpenSSH named pipe，失败后回退 Pageant |
| 串口设备路径     | `/dev/tty.*`                     | `COM1`, `COM2`, ...        |
| 环境变量分隔符   | `:`                              | `;`                        |
| 路径分隔符       | `/`                              | `\`                        |
| 行尾符           | `\n`                             | `\r\n`                     |

#### 3. SSH Agent 当前实现

- Unix：通过 `AgentClient::connect_env()` 连接 `SSH_AUTH_SOCK`。
- Windows：优先连接 OpenSSH Agent named pipe，再通过 `AgentClient::connect_pageant()` 回退到 Pageant。
- 以上代码路径已实现；Windows OpenSSH Agent 与 Pageant 仍必须按 `docs/release-readiness.md` 做实机验证。

#### 4. 串口当前实现

- 使用 `serialport` crate 统一枚举 macOS、Windows 和 Linux 设备，不手工扫描 `/dev` 或注册表。
- 枚举、打开、读取和写入均避免阻塞 Tokio worker；写入使用 `write_all`，拔线或 EOF 会清理 session。
- 设备命名、流控、精确写入和运行中拔线仍必须使用真实硬件验证。

### 前端跨平台

#### 1. 平台检测钩子

```typescript
// src/hooks/use-platform.ts
import { useMemo } from 'react'

export function usePlatform() {
  return useMemo(() => {
    const userAgent = navigator.userAgent.toLowerCase()
    const isMac = userAgent.includes('mac')
    const isWindows = userAgent.includes('win')
    const isLinux =
      userAgent.includes('linux') && !userAgent.includes('android')

    return {
      isMac,
      isWindows,
      isLinux,
      isDesktop: isMac || isWindows || isLinux,
    }
  }, [])
}
```

#### 2. 快捷键差异

```typescript
// macOS 使用 Cmd (⌘)，其他平台使用 Ctrl
const shortcut = isMac ? '⌘K' : 'Ctrl+K'

// 修饰键映射
const modKey = isMac ? 'metaKey' : 'ctrlKey'
```

#### 3. 系统路径差异

```typescript
// Windows 路径格式化
function normalizePath(path: string): string {
  if (isWindows) {
    return path.replace(/\//g, '\\')
  }
  return path
}

// 获取用户目录
async function getHomeDirectory(): Promise<string> {
  // 使用 Tauri 的 path API
  const { homeDir } = await import('@tauri-apps/plugin-os')
  return homeDir()
}
```

### Tauri 跨平台配置

#### 1. Cargo.toml 特性

```toml
[dependencies]
portable-pty = "0.9"
serialport = "4.9"
```

#### 2. tauri.conf.json 配置

```json
{
  "bundle": {
    "active": true,
    "targets": "all",
    "windows": {
      "webviewInstallMode": {
        "type": "embedBootstrapper"
      }
    }
  }
}
```

### 跨平台检查清单

> 开发任何新功能时，请检查以下事项：

- [ ] **Rust 后端**: 是否使用了 `#[cfg(unix)]` / `#[cfg(windows)]` 条件编译？
- [ ] **路径处理**: 是否正确处理了不同平台的路径分隔符？
- [ ] **环境变量**: 是否正确处理了不同平台的环境变量格式？
- [ ] **串口设备**: 是否处理了 macOS (`/dev/tty.*`) 和 Windows (`COM*`) 的差异？
- [ ] **快捷键**: 是否处理了 macOS (⌘) 和 Windows/Linux (Ctrl) 的差异？
- [ ] **UI 显示**: 是否有平台特定的 UI 元素需要调整？

### 已知的跨平台问题

> 在 `docs/issue.md` 中记录已发现的跨平台问题

---

## 常见任务

### 运行应用程序

```bash
# 仅运行前端
pnpm dev

# 运行完整的 Tauri 应用
pnpm tauri dev

# 构建生产版本
pnpm tauri build
```

### 添加新依赖

**前端 (npm):**

```bash
pnpm add <package-name>
```

**后端 (Rust):**
编辑 `src-tauri/Cargo.toml` 并运行 `cargo update`

### 数据库

应用程序使用 SQLite（通过 `tauri-plugin-sql`）。数据库操作从前端使用 SQL 插件 API 完成。

详细表结构请参考 `docs/project.md` 中的"数据库表结构"部分。

---

## 实现状态总览

### Phase 1 - MVP ✅ 已完成

- ✅ SSH 连接 (密码认证)
- ✅ 终端模拟 (xterm.js)
- ✅ 多标签页
- ✅ 主机保存/组管理/收藏夹
- ✅ 本地终端

### Phase 2 - 核心功能 ✅ 已完成

- ✅ SSH 密钥认证（前后端完整接线）
- ✅ SFTP 文件传输（上传、下载及文件操作）
- ✅ 端口转发基础实现（Local / Remote / SOCKS）
- ✅ 命令历史、Snippet、分屏模式

### Phase 3/4 - 高级与企业功能 ✅ 代码完成，外部实机待验证

- ✅ SSH Agent 登录认证；主机链主终端入口支持 password/key/agent/cert；Vault 加密
- ✅ Agent forwarding 独立 opt-in、显式请求、handler 授权、连接池隔离与共享边界已实现
- ✅ 多工作区、远程存储、团队云同步、冲突处理和离线队列
- ✅ 本地 PTY 创建、shell 启动及写入、resize、关闭控制 I/O 已移入 blocking pool，避免阻塞 Tokio worker
- ✅ 串口连接、SSH 证书认证和高级脚本
- ⚠️ Windows/Linux、Pageant、Jump Host、本地 PTY 和串口硬件仍需实机验证

### Phase 9.4 - RC 可靠性 🔄 进行中

- ✅ 冷启动压力采样工作流（300 样本、`--expected-samples`、verdict 门禁）已落盘
- ✅ F 轮 run `41683645429`（`7600963`）：**298/300（0.67%）**，首次点估计低于 1%；`terminal-mounted=300`，late-tab 修复在这一轮生效
- ✅ **两个失败已定位为确定性缺陷，不是 WebKit 崩溃**：228 = App chunk 的 8 秒 deadline 被错传成 terminal fallback deadline；229 = 共享 WKWebView localStorage 的 local-only recovery journal 污染（两个样本的 `local-1793728115282` tab id 生成时间早于 229 的 `capturedAt`）
- ✅ Phase 9.4.2 代码：`startup-recovery-arbiter` 状态机；layout 读取失败抛错重试；workspace/layout 3 秒超时；`loadHosts` generation 竞态；用户输入与程序化写入区分；journal 不再遮蔽 remote 布局；fallback 与用户 tab 合并
- ✅ 测量链：失败样本补 `binarySha256`/fixture/stages；checkout `fetch-depth: 2`；汇总器 `--require-provenance` / SHA / timeout / mount fail-closed；每样本前清空 WebKit 数据；新增 1 ms 强制超时 + 正常样本的隔离验证
- ✅ 本地门禁：前端 **153 文件 / 1393 项**、冷启动相关脚本 **83 项**、typecheck、ESLint、source-size **568 文件**、actionlint 通过；本机真实回归 **10/10 remote、0 local**，隔离验证 **ISOLATION_PASS**
- ✅ **G 轮真实 runner（run `41838269784`，`ac01091`）：300/300（100%），`RELIABILITY_PASS`**；`remote=300`、0 个 local；中位 3412 ms / p95 3722 ms；隔离验证 **ISOLATION_PASS**
- ✅ **第二轮 artifact 复算（run `41843065808`）：300/300**；首次 remote 299/local 1（样本 37 的临时 local 在 5124 ms 被 remote 替换），最终 remote 300；旧首次挂载门禁已修
- ✅ **clean 轮（run `41850205866`，`d4a972a`）：300/300（100%）**；首次与最终均 `remote=300`；中位 3721 ms / p95 5482 ms；三个 run 合计 **900 样本，0 个最终 local**
- ✅ **WebKit CRASHSTRING 已排除为失败信号**：控制组成功样本各 1 次 `CRASHSTRING`、0 个 `processExits`
- ✅ 六份验收证据已由真实矩阵 run `41841781191` 重采（`ac01091`，指纹 `d14fb1d1…`，debug `0eb823fa…`、release `a1cf8181…`），门禁 **0 problem**；最终 CI `41850097122`（`d4a972a`）**11/11 success**
- 📋 Phase 9.4.2 冷启动收口完成；剩余 RC 阻断是跨版本升级/回滚、Windows/Pageant/串口/物理键盘/IME、签名/公证、身份迁移与真实 Vault 解锁（NOT_RUN/BLOCKED_EXTERNAL）

### Phase 9.5 - Integration Closure & Real Upgrade Foundation ✅ 基础完成

- 分支 `feat/phase9-5-upgrade-integrity`，已重放到 PR #7 `00715d6`
- ✅ PR #6：**已合并**为 `9a0ca15`（2026-11-05T03:24:04Z），main 已更新；合并前 `CLEAN`、11/11、evidence 0
- ✅ PR #7：已 rebase 到 main（18/18、0 冲突、证据门禁 0、source-size 568），head `00715d6`，base 已改为 `main`
- ✅ PR #8：已重放到 `00715d6`，head `1f04c91`，5 commits、40 文件，仍为 Draft
- ✅ 真实 A→B：发布 `0.0.1-dev.1`（`73cf7483…`）→ 发布 `0.0.1-dev.2`（`2c9a0ca3…`）PASS；dev.1 → 当前源码 `0.0.1-dev.3-local`（`66f2465d…`）PASS
- ✅ schema：hosts 20→22 列（`agent_forwarding`、`shell_integration`）；settings 全键、workspaces/layout、Team Sync 本地 5 表、vault 文件逐字段 PASS
- ✅ 当前 B 的 `pre-migration-<epoch>.db` 已生成且可读回；dev.2 无备份能力，标 NOT_RUN
- ✅ 故障：损坏 DB、只读数据目录、重复启动、备份可读均 PASS；迁移中断/磁盘满/自动恢复/B→A 降级 NOT_RUN
- ✅ CI：`Upgrade E2E` run `41954815468` **success**（A→B + corrupt/read-only/restart）；PR #8 重放后 run `41961803808` 也 **success**；普通 CI `Repository gates` 已加入 `scripts/verify-install/*.test.mjs`
- 🟡 Linux/Windows 升级适配器 NOT_RUN；Windows APPDATA 实际未隔离且现有脚本会删除真实目录，禁止在真实 profile 上跑
- 🟡 真实 Vault 解锁、Team Sync 服务端同步、updater 运行时下载/安装/重启、签名/公证、身份迁移、RC/Release 均未闭合
- 📋 Phase 9.5.1：Linux fail-closed 适配器、Windows 一次性 profile/VM、迁移中断/磁盘满/恢复 E2E、updater 升级链、把升级证据纳入 release 指纹

### Phase 9.5.1 - Cross-Platform Upgrade & Recovery Hardening 🟡 实现完成，平台证据待补

- ✅ 故障五事实（`FAULT_INJECTED` / `APPLICATION_FAILURE_OBSERVED` / `ORIGINAL_DATA_PRESERVED` / `NO_PARTIAL_MIGRATION` / `RECOVERY_SUCCEEDED`）与 5 项负测试；独立 `check-upgrade-evidence.mjs` 门禁
- ✅ 当前 HEAD CI 升级 run `42003371472`：5/5 job success、macOS current 7/7；B=`0.0.1-dev.4-local`、source `78dd0d8`、DMG SHA `dcd865d1…`；普通 CI `42003381820` 11/11
- ✅ 真实中途迁移中断：`agent_forwarding` 提交后、`shell_integration` 前 SIGKILL；重启收敛、字段级验证 PASS
- ✅ 备份恢复：复制 `pre-migration-<epoch>.db`、删除 WAL/SHM、A 启动读回、SHA 一致
- ✅ Linux x64 DEB：真实 `apt-get`/dpkg、`dpkg-query` 版本变化、字段级数据 PASS（run `41972602296`）
- 🟡 Linux AppImage：payload-only job success，**报告为 PARTIAL**（同路径替换 + 替换后 SHA PASS）；headless Xvfb 下 bundled WebKit EGL 启动失败，系统 WebKit 回退又受 bundled GStreamer/GLib 符号版本阻断，启动/迁移显式 NOT_RUN；详见 `docs/phase9-5/linux-upgrade-verification.md`
- 🟡 Windows：只读隔离预检在 `windows-latest` 正确 fail-closed；升级 E2E 仍 NOT_RUN，需一次性 profile/VM
- ✅ 六份实机证据因 smoke-only 迁移延迟变为指纹 `b73c5fd2…`，已用官方流程重采（run `41970525110`，0 problem）；未手改旧 manifest
- 📋 未完成：Windows 升级 E2E、Linux AppImage stock 启动、磁盘满/Linux 故障注入、真实 Vault 解锁、Team Sync 服务端、签名/公证/updater/身份迁移

### Phase 9.5.2 - Upgrade Trust & Secure Data Continuity 🟡 实现完成，外部环境待补

- ✅ 六份证据因 `vault_tests.rs` 已知答案测试改变源码指纹，已用官方流程 run `41998303201` 重采（`fd9cc8ac…`，0 problem）；未手改旧 manifest
- ✅ 场景级升级证据契约：10 个场景、22 项契约/负测试；`PASS` 必须全部 required checks/facts PASS，只有 AppImage payload-only 允许 `PARTIAL`；校验 `sourceSha`/`runId`/artifact status/problems/expected SHA、恢复后 A 启动、降级 B 列保留、中断缺失列
- ✅ 备份恢复加固：checkpoint busy/log/checkpointed 校验、先删 sidecar 再 rename、最早 `pre-migration-*` 备份、恢复前 A 快照校验、A 启动证据
- ✅ Vault：Node 24 Argon2id/AES-GCM 独立 fixture + Rust 已知答案测试；升级后 B 文件中的加密条目可解密、错误密码拒绝（app-level unlock 仍 NOT_RUN）
- ✅ Team Sync：修复 TeamMember `joinedTxid` BigInt HTTP 序列化；新增 full AppModule + 真实 Nest HTTP + 真实 PostgreSQL 同步测试（PG 12 文件/96 项）
- 🟡 Windows：身份+路径+owner+reparse+existing data+cleanup+VM attestation 状态机，8 项负测试；共享 runner fail-closed；一次性 profile/VM 与 A→B **NOT_RUN**
- 🟡 降级：A 读取加法 schema + B 快照字段保留 PASS；未来不兼容 schema 拒绝 **NOT_RUN**
- 🟡 磁盘满/busy checkpoint/恢复 crash point/**ENOSPC** **NOT_RUN**
- 🟡 Updater：latest.json 静态契约/负测试；运行时下载/验签/安装/重启 **NOT_RUN**；release manifest deb/arm64/签名验证缺陷仍存在
- 📋 代码 HEAD `78dd0d8`（文档 `eccabe6`）；最终 CI/证据重采结果见 `docs/phase9-5/phase9-5-2-implementation.md`

### Phase 9.5.3 - Process Lifecycle & Crash-Safe Recovery 🟡 P0 完成，外部环境待补

- ✅ 异步进程生命周期：`process-lifecycle.mjs`，真实 exit/close、SIGTERM→SIGKILL、日志 close 后写入、7 项 dummy child 测试；不再用 `Atomics.wait`；E2E `42019746261` 11 次 stop 全 graceful、0 forced
- ✅ 恢复状态机：`PREPARE→QUIESCE→VERIFY_BACKUP→STAGE→VERIFY_STAGED→COMMIT→VERIFY→COMPLETE`，crash point 仅 `TERMINAL_TEST_CRASH=1` 启用；报告记录 `backup restore stages`
- ✅ busy checkpoint：真实第二个 SQLite 连接持读事务，checkpoint 非零退出
- 🟡 进程组/WebKit/PTY/lsof quiescence **NOT_RUN**；crash point 真实逐点执行 **NOT_RUN**
- 🟡 磁盘满/ENOSPC、Windows disposable profile/VM、Vault app-level、Team Sync 跨版本客户端、updater 运行时 **NOT_RUN**
- 🟡 AppImage 仍 payload-only（stock 启动 NOT_RUN）
- ✅ 最终 E2E `42019746261` 5/5、CI `42019753323` 11/11；代码 HEAD `d958e28`；判定见 `docs/phase9-5/phase9-5-3-implementation.md`

### Phase 9.5.4 - Crash Recovery Evidence & Upgrade Safety Closure 🟡 P0 门禁完成，真实 crash 矩阵已通过

- ✅ 严格 `requireStopped`：拒绝 spawn-error/timeout/exit/close/logError/非预期信号；A/B、恢复、降级、Linux 路径统一 `stopChecked`
- ✅ 终止语义拆分：clean-exit / terminated-by-sigterm / forced-sigkill / spawn-error / timeout；日志写在 close 内且失败独立诊断
- ✅ quiescence：PROCESS_EXITED/STREAMS_CLOSED/**OWNED_CHILDREN_SETTLED**/DB_HANDLES_RELEASED 四事实；E2E `42047193259` 的 10 份报告全 PASS（含 Linux WebKitGTK 子进程）；Windows 无 pgrep，仍 NOT_RUN
- ✅ **真实 crash 矩阵**：`restore-worker.mjs` 独立进程在 8/8 阶段真实 `SIGKILL` + control；父进程断言 PID 归属、`signal=SIGKILL`/`code=null`、精确文件集 SHA、`integrity_check` 与内容读回；**8/8 PASS**
- ✅ **恢复重试**：崩溃后独立 retry 进程，6 阶段 `restored`、2 阶段 `already-restored`，最终文件集恰好 `{terminal.db: 备份 SHA}`；产品启动时自动恢复仍 **NOT_RUN**
- ✅ 恢复状态机 8 阶段 + `backup restore stages`；Harness 恢复改为 spawn `restore-worker.mjs`，与矩阵共用一份实现；busy checkpoint 真实第二连接测试 **PASS**
- ✅ `raceAfter()` 清理 `Promise.race` 遗留计时器，脚本测试不再被 30s 定时器拖住；`process-lifecycle` 10/10
- ✅ **staged restore ENOSPC**：真实 64 MB HFS+ DMG（Linux 用 size-capped tmpfs，无 sudo 显式 skip）上 restore 失败后主库 SHA 不变且可读，释放空间后 retry `restored`，伪造 staging 被丢弃
- ✅ **产品迁移 disk-full（Phase 9.5.5）**：64 MB DMG + 24 MB A 时代 DB + 约 8 MB 空闲；B 满卷未完成迁移（0/2 新列），A 数据可读，释放空间后迁移收敛并生成可读备份；E2E `42061498904` 五事实 PASS；`0602541` 起报告纳入归档与阻塞门禁；安装 B/目录 fsync 仍 **NOT_RUN**
- 🔴 Windows disposable、Vault app-level、Team Sync 跨版本、updater 运行时、AppImage stock **NOT_RUN/PARTIAL**
- 📋 判定见 `docs/phase9-5/phase9-5-4-implementation.md` 与 `real-crash-point-matrix.md`

### Phase 9.6 - Product Recovery & Cross-Platform RC Closure 🟡 P0 产品恢复完成，外部平台待补

- ✅ **产品启动自动恢复**：`src-tauri/src/db_recovery.rs`；迁移前标记、启动检测、快照校验、8 阶段恢复、脱敏状态；部分迁移自动恢复，无有效快照 MANUAL 且不覆盖；二次启动幂等
- ✅ E2E `42146486221`（`b460faf`）**5/5**，interrupted 报告 `product recovery after interruption=PASS`（真实 B 启动检测并恢复快照）
- ✅ 恢复 UI：启动查询状态，MANUAL/RESTORE_INTERRUPTED 阻断主界面并显示脱敏 state/reason；不提供危险覆盖操作
- ✅ 证据重采：`real-machine-matrix` run `42158238718` 3/3，新指纹 `47c25a03…`，官方门禁 0 problem；CI `42160597380`（`8a7a0e4`）**11/11**
- 🟡 Windows NSIS、Vault app-level、Team Sync 跨版本、updater 运行时、安装 ENOSPC、AppImage stock **NOT_RUN/PARTIAL**
- 📋 判定见 `docs/phase9-6/implementation.md`

### Phase 9.6.1 - Recovery Safety Audit & Startup Gate Hardening 🟡 P0 门禁完成，外部平台待补

- ✅ **启动门禁 fail-closed**：`StartupGate` 根组件只有 HEALTHY/RECOVERED 才挂载业务 App；Tauri 状态异常/非法对象一律阻断；`getDb()` 在 pending/blocked 抛错；前端 14 项负向测试
- ✅ **裁决持久化**：`RecoveryVerdict` 保存本次启动状态，`db_recovery_status` 只读，`db_recovery_retry` 显式重跑
- ✅ **标记 v2**：Core/Team 共用 `targets[]`+`migrationId`，合并写入、v1 兼容；完成清除由后端校验目标列 + integrity
- ✅ **备份边界**：canonicalization 拒绝备份目录外符号链接与 live DB
- ✅ **Windows 目录 fsync**：`FILE_FLAG_BACKUP_SEMANTICS`，仅 `ERROR_INVALID_FUNCTION` 容忍
- ✅ E2E `42174132285`（`bf6e392`）5/5；证据矩阵 `42174128131` 3/3，指纹 `fbfa5a00…`，门禁 0
- 🟡 多实例恢复锁、真实 Windows `cargo test`、Team 应用级崩溃 E2E **NOT_RUN**
- 📋 判定见 `docs/phase9-6/phase9-6-1-safety-closure.md`

### Phase 9.6.2 - Migration Transaction & Recovery Concurrency Closure 🟡 标记/锁/门禁收口完成，真实多进程 E2E 待补

- ✅ **损坏/未知版本标记 fail-closed**：`read_marker` + `validate_marker`，绝不覆盖未知事务；备份失败只回滚本次创建的标记，合并时保留旧快照
- ✅ **活动快照 pin**：`active_snapshot` 固定保留标记引用的快照；标记不可读时跳过清理
- ✅ **跨进程恢复锁**：`RecoveryLock`（OS 文件锁），启动有标记先加锁、第二实例 fail-closed；句柄级测试通过，**两个真实进程并发 E2E NOT_RUN**
- ✅ **前端门禁缓存绕过修复**：`getDb` 先断言门禁，`select` 不再把门禁拒绝吞成 `[]`；4 项新测试
- ✅ **Windows 原生恢复测试**：windows-latest job `127803321020` 实跑 `cargo test --lib db_recovery` **9 passed / 0 failed**（含 Windows-only 目录 flush）；修复 `ERROR_ACCESS_DENIED`
- ✅ E2E `42189361366`（`af33ea2`）**5/5**；证据 `42214762202`（`7df9e3a`）指纹 `c138d564…`，官方门禁 0 problem；旧 CI `42191186517` 为 10/11（仅证据未提交）
- 🟡 Team 应用级 SIGKILL、Windows 完整文件系统矩阵/NSIS A→B **NOT_RUN/PARTIAL**
- 📋 判定见 `docs/phase9-6/phase9-6-2-recovery-concurrency.md`

### Phase 9.6.3 - Final Recovery Safety Closure & Phase 9.7 Entry Gate 🟡 数据安全闭环，平台项待补

- ✅ **事务所有权**：标记 v3（`transaction_id`/`owner_pid`/`owner_token`）；跨进程或旧版本标记拒绝合并；扩展前验证快照不含新目标列；真实只读目录注入 `VACUUM INTO` 失败后标记逐字节回滚，下一次启动恢复事务 A
- ✅ **恢复互斥**：`RecoveryLock` = OS 文件锁 + tokio 进程内互斥 + `migration_active`；启动每次探测锁、第二实例 fail-closed；真实双进程 E2E（持锁拒绝、SIGKILL 释放、ALTER 中被杀后恢复、并发启动只恢复一次）
- ✅ **完成语义**：完成/清除核对事务 ID；标记清除失败返回 `RestoreInterrupted`；retry 的锁失败与迁移进行中均写入一致的阻断裁决
- ✅ **Windows**：windows-latest `cargo test --lib db_recovery` **19 passed**，含目录写探测与“打开中数据库不得半替换”
- ✅ **Team 应用级 SIGKILL**：1/3/5/10 目标点、Core 完成/Team 部分、快照/恢复/幂等/字段级数据全部 PASS；E2E `42249215589`（`65299c8`）**5/5 jobs success**
- 🟡 已运行实例在另一实例恢复期间的普通写入、Windows reparse/ACL/NSIS A→B 仍 PARTIAL/NOT_RUN
- 📋 判定见 `docs/phase9-6/phase9-6-3-final-data-safety.md`

### Phase 9.7 - Cross-Platform Product Acceptance & RC Hardening 🔄 P0-A 完成，产品验收进行中

- ✅ **单实例**：`tauri-plugin-single-instance v2.5.5` 首个注册插件；第二次启动激活/重建主窗口；`instance.lock` 在任何数据库访问前持有，`RuntimeLockHandle` 校验 inode，锁文件被删除/替换即失效
- ✅ **Retry 绕过封堵**：`retry_recovery(..., runtime_held)`、完成迁移、备份命令与前端 `getDb` 全部校验运行时锁；未持锁不得升级为 HEALTHY
- ✅ **P0-A.2 会话锁闭合**：`getDb` 每次调用（含缓存/初始化中）校验锁；锁失效即关闭缓存句柄并阻断。锁身份取自已加锁 fd，Unix 对比 inode、拒绝 symlink/替换；Windows 用 creation_time+size 近似（PARTIAL）。plugin-sql 直接命令的信任边界已记录（不做前端万能声明）
- ✅ **真实三进程 E2E**：从 B DMG 安装并校验 SHA；第二次启动 code 0 并激活首进程、仅一个 DB；SIGKILL 后第三进程取得锁、读到并改写 probe 行；E2E `42344829575`（`c68aebb`）**5/5**
- ✅ **Vault 服务级应用链路**：smoke 构建 + 隔离标记触发的 `VaultService` probe，覆盖创建/锁定/错误密码/改密/重启持久化；结果经 `smoke-vault-probe` feature 写文件；密码/秘密不入日志。UI 自动化与 A→B 跨版本 **NOT_RUN**
- ✅ **WP3 Team Sync 跨版本已实跑**：`v0.0.1-dev.2` 源码（固定 `835fae82…`）与当前 HEAD 各自独立进程，真实 HTTP/PG/磁盘 SQLite。A 首次推送/拉取 PASS，当前客户端在 A 数据库上升级并推送脏行 PASS；**A 的第二次同步 FAIL**：服务端把毫秒游标判为超出安全水位并返回全量窗口，历史客户端裸 `INSERT` 命中 `UNIQUE constraint failed`。已记录 finding 与复现脚本；CI 中该步骤是诊断（`continue-on-error`），不冒充产品门禁
- ✅ **WP4 Updater 运行时（macOS arm64）**：`smoke-updater` feature 下的 Rust 探针完成 check → download → minisign 验签 → install → restart；临时密钥、loopback HTTP、两次真实构建、测试 identifier 隔离。9 用例全 PASS（正向安装重启、数据保留、7 个负向拒绝且无半安装）；Windows/Linux 运行时与正式签名仍 NOT_RUN/BLOCKED_EXTERNAL。见 `docs/phase9-7/updater-runtime.md`
- ✅ **路由切换闪烁修复**：`RouteTransition` 改为同步按 pathname 设 key（消除新页面先挂载再重挂），外层不透明、动画只作用于内层内容；Vault 等页面不再透出背后的终端层。回归测试 `route-transition.test.tsx`，旧实现会让它失败
- 🟡 窗口焦点（headless）、Windows NSIS、AppImage stock 仍 **NOT_RUN/BLOCKED_EXTERNAL**
- ✅ 最终 E2E `42365420354`（`64db332`）5/5，此前 `42356452096`（`49e9903`）同为 5/5；证据矩阵 `42447284830`（`2695f5c`）3/3，指纹 **`32729825…`**（debug `133c8daa…`、release `8b8c2e5d…`），门禁 0 problem；最终 CI 见 PR
- ✅ **Vault Escape 竞态修复**：窗口 `keydown` 监听改为注册一次并通过 ref 读取当前层级，消除告警刚渲染、effect 尚未重注册时 Escape 被旧闭包忽略的一帧；`packages/frontend/src` 因此变更并触发过一次证据重采
- ✅ **vault 并发创建双赢修复（CI 实测 `created=2`）**：`create_new` 赢家若在取锁前被抢占，回收者先写盘后它仍会覆盖；现在 `Fresh` 分支取锁后复查 `is_unfilled_placeholder(path)`，两分支同锁下决出唯一赢家。`src-tauri/src` 因此变更，六份证据按规则重采为 `32729825…`（run `42447284830`，`2695f5c`），门禁 0 problem，未手改 manifest
- 📋 WP3 交付见 `docs/phase9-7/team-sync-cross-version.md`；跨版本兼容性**未通过**，是 RC 阻塞项
- ✅ **夜间 P0 修复**：SFTP 会话绑定 hostKey、切换即关闭旧会话并丢弃过期 generation 响应（双主机竞态测试旧实现失败/新实现通过）；云团队创建改走真实 `POST /teams` 并持久化服务端 id（失败不提示成功）；历史毫秒游标按最低版本策略返回 426（ADR `adr-legacy-sync-policy.md`）
- ✅ **夜间数据安全修复（代码审查）**：云同步不再删除 local/其他 endpoint 的共享；敏感态冲突返回 `SENSITIVE_STATE_MISMATCH`；`operation=DELETE` push 明确拒绝；不完整 resync 不再清理本地行；SFTP 在途会话复用/卸载关闭；端口转发读写拆分消除全双工死锁
- ✅ **夜间 UI 修复**：Settings loading/ready/error + 重试 + 未保存回滚；Hosts 加载失败重试；Host Dialog 改 shadcn Dialog（焦点/Esc/未保存确认）；侧栏 Arrow/Home/End 键盘调整；设置/主机/端口转发/钥匙串/SFTP/片段/团队/命令面板全量中文化（bundle 预算 577→588 KB，按预算注释逐次说明）
- 🟡 未修但已记录（`docs/phase9-7/overnight-review-findings.md`）：-R 远端转发未接线、SSH writer 超时竞态、协议 1 无游标首同步截断、teamApi 单例跨 endpoint、上传截断远端文件、SFTP mtime；UI 截图因本机无辅助功能/录屏权限 NOT_RUN
- ✅ **Vault 生产构建门禁**：无 feature 时 `vault_probe_report` no-op；生产 bundle 无 probe 常量、smoke overlay 有 probe，均有构建断言
- 📋 判定见 `docs/phase9-7/phase9-7-product-acceptance.md`、`single-instance-e2e.md`、`vault-app-e2e.md`、`session-lock-safety.md`

### Phase 9.8 - Data Integrity, Sync Isolation & Real SSH Acceptance 🟡 Draft PR 完成

- ✅ **9.8-A SFTP staged upload**：暂存文件 + 备份替换，失败不再截断原文件；18 项故障测试 + 真实 OpenSSH sftp-server 验收；PR #10。
- ✅ **9.8-B1 同步身份隔离**：不可变 round 上下文，分页中途切换 endpoint/token/身份即中止；两个真实 HTTP 服务端测试；PR #11。
- ✅ **9.8-B2 首同步整窗**：`X-Sync-Protocol` 协商，协议 1 整窗 ≤5000、超限 426，矛盾声明 426；真实 PG 0/1/199/200/201/500 矩阵；PR #12。
- ✅ **9.8-C1 SSH writer 超时**：区分队列超时/已开始超时，已开始的写超时退役 writer 并报“可能已部分送达”；14 项测试；PR #13。
- ✅ **9.8-C2 `-R` 真实 SSH**：真实 sshd 上绑定、双向、并发、半关闭、cancel、重复绑定、断开释放；`-L` 回归；PR #14。
- ✅ **9.8-D 修改时间与本地化**：SFTP 列表改用 `modified()`，未知为 `None` 显示 `—`；新增三语键集 parity 测试；PR #15。
- ✅ **集成与审查**：PR #16 合并六个 WP；PR #9 审查判定 `REQUEST_CHANGES`（同步错误无 UI 提示），已在集成修复（Teams 错误横幅 + 重试）。
- ✅ 证据：矩阵 `42464747336` 3/3，指纹 `df379960…`（debug `223989bc…`、release `a290c36b…`），门禁 0 problem。
- 🟡 真实 GUI 截图 NOT_RUN（无 Screen Recording 权限）；`-R` 打包产品实机、Windows sshd fixture 仍 NOT_RUN。
- ✅ 最终 CI `42480227136`（`6a19662`）**11/11 success**；此前 Linux/Windows 打包因
  `tauri-apps/binary-releases` 返回 502/504 多次失败（本机 curl 复现），`ci.yml` 的
  deb+appimage 与 NSIS 步骤改为**有界重试**（4 次、20/40/60 s 退避），仍失败则
  报错退出，不把打包失败伪装成通过。
- ✅ Upgrade E2E `42481700333`（`4f7b83b`）**6/6 success**。

### Phase 10 - Personal Daily Driver ✅ 已合入（PR #22 → `cde1e0c`）

定位从"广泛的管理平台"收敛为个人日用终端；原则 Terminal-first / Local-first /
Keyboard-first / Reliability-first。基线 `main = 18d6ed0`。

代码冻结点 `57bbe2e`，证据 run `42627456782`（指纹 `22087920…`），合入前 CI **11/11**；
main 上 `cde1e0c` 的 CI 同为 11/11。`DAILY_DRIVER_READY` / `TABBY_REPLACEMENT_READY` 仍为 **NO**。

- 📄 交付文档：`docs/phase10/01-current-state-audit.md`（现状审计）、`02-personal-terminal-prd.md`、
  `03-ui-design-system.md`、`04-architecture-and-credential-policy.md`（凭据 ADR）、
  `05-tabby-migration.md`、`06-daily-driver-acceptance.md`
- ✅ **M1 凭据边界**：`credential-boundary`（CredentialRef/SecretProvider/SessionCredentialResolver）+
  `vault-secret-provider`；`hosts` 保存路径 SQL 中 `password`/`private_key` 恒为 NULL，
  秘密进 Vault，行上只留 `credential_ref`（新增列）。连接时解析：内联秘密优先；
  有引用但 Vault 不可用 → 失败并说明，不退化为空密码。负向测试在旧实现上 4 项失败。
- ✅ **M1 `ssh_keys` 也已进 Vault**：`private_key` / `passphrase` 写 NULL，秘密进 Vault；
  编辑时不重输则保留原值（否则会静默删掉已存私钥）
- ✅ **M1 导出脱敏**：普通导出与**团队包导出**两条路径都走字段白名单，
  `password`/`private_key`/`passphrase` 不在白名单内；团队包这条是第二轮独立审查发现的漏网路径
- 🟡 **M1 迁移未运行**：`credential-migration.ts` 与 12 项测试就绪，执行需用户显式授权
  （写 Vault + 清明文列）；历史明文 WAL/备份清理同样待授权
- ✅ **M2 主机搜索**：命令面板改为全量排序后截断（原 `hosts.slice(0,20)` 使第 21 台永不可搜），
  1/20/21/100/1000 矩阵测试
- ✅ **M2 Quick Connect**：新增 `ssh -p 2222 user@host`（选项前置）支持，36 项语法矩阵
- ✅ **M2 快捷键持久化**：写入 settings 表、冲突显式拒绝、恢复默认、导入导出；
  顺带修复"恢复默认把 Ctrl+J 换成 Ctrl+K"的按 action 合并缺陷
- ✅ **M2 安全粘贴**：统一 PastePolicy，多行/控制字符/超大文本先预览确认，不改写、
  不隐式回车；桌面右键与移动端菜单共用
- ✅ **M3 Terminal-first**：导航分 primary/secondary/advanced；索引路由指向终端常驻层
  （element: null，避免第二个 TerminalContainer）；不删路由
- ✅ **M3 扩展 OpenSSH 导入**：解析 + 导入计划完成（42 项测试），Import 不覆盖、幂等、
  私钥只存路径；UI 未接；Tabby 格式 NOT_RUN（无稳定样本，不猜）
- ✅ **两轮独立审查**：外部指出四处 P0；修复后再由独立 agent 逐条证伪，**推翻了先前两项 PASS**
  （团队包导出泄露、`HOST_WRITE_PATH_UNIFIED` 越界结论——Rust `db_import/writer.rs` 仍绑定秘密列）。
  完整记录见 `docs/phase10/09-pr22-review-remediation.md` §12
- ✅ **M2 快捷键失败可见**：`ShortcutPersistBanner` 在设置面板显示失败原因并可重试；
  接线测试断言「把横幅摘掉就变红」
- ✅ **首次运行保存密码**：`availability()` 区分 `uninitialized` / `locked` / `unusable`，
  文案分别指向创建 / 解锁 / 检查（此前把「没有 Vault」报成「Vault 已锁定」）
- 🟡 未验证：真实 GUI 截图（无 Screen Recording 权限）、SHELL_KEYBOARD_COMPATIBILITY、
  TERMINAL_SESSION_LIFECYCLE、SFTP 真实 E2E 本轮未重跑
- 🔴 已知未修（`docs/phase10/09-pr22-review-remediation.md` §12.3）：新存主机需重载列表、
  损坏 `credential_ref` 退化为空凭据、导出仍带 `syncServiceToken`、SSH key 秘密无消费方；
  以及主机对话框内没有直接创建 Vault 的入口
- 📋 `DAILY_DRIVER_READY=NO`、`TABBY_REPLACEMENT_READY=NO`（需 7 天真实使用数据）

### Phase 10.1 - Credential Security Closure ✅ 已合入（PR #23 → `00643e7`），判定 PARTIAL

基线 `main = 7c1524e`，分支 `feat/phase10-1-credential-security-closure`，**PR #23 已 squash 合并为
`00643e7`（2026-11-10T05:22:51Z）**，本地与远端分支均已删除。
**本轮不是重复实现 Phase 10，而是补上它漏掉的全部入口。**

- ✅ **P0 Rust 导入明文写入**：`db_import/writer.rs` 的 `HOST_INSERT`/`HOST_UPDATE`/
  `SSH_KEY_INSERT`/`SSH_KEY_UPDATE` 不再有 `password`/`private_key`/`passphrase`
  占位符——秘密列在 SQL 文本中即为字面 `NULL`。这不是「绑定 NULL」，重新引入必须
  同时改 SQL 与参数构造，`db_import/tests.rs` 直接断言
- ✅ **导入秘密三态策略**：`secrets: reject|migrate|discard`，缺省与未知值都按
  `reject`。拒绝发生在 `BEGIN` 之前，返回各类型计数。`migrate` 要求每行带
  `bound_credential_ref` 且不得残留明文；`discard` 不伪造引用并返回需重绑清单
- ✅ **源设备引用永不入库**：文件的 `credential_ref` 只用于生成提示；
  `bound_credential_ref` 是唯一可持久化的引用（跨设备 Vault 主密钥不同）
- ✅ **四条导入入口统一**：文件、云同步（`downloadFromServer`）、团队包、Merge/Replace
  全部走 `importWithSecretPolicy`
- ✅ **P1 `syncServiceToken` 泄露**：它是 `app_settings` **值内部**字段，删表 key 无效。
  改为字段级白名单（`settings-export-policy.ts`），未知字段默认不导出（fail closed）；
  `team_settings.apiToken` 同处理；导入不覆盖本机 token
- ✅ **P1 版本化 CredentialRef**：`{kinds, provider, version}`，key 为
  `host:<id>:<version>:<kind>` 与 `ssh-key:<id>:<version>:<kind>`。写入新版本 →
  读回 → 单语句切换 → 清理旧版本；每个崩溃点只留完整旧版或完整新版
- ✅ **命名空间拆分**：host 与 ssh-key 此前共用 `host:`，同 id 会互读秘密
- ✅ **清除顺序反转**：先 UPDATE 置 NULL 再删 Vault，避免悬空引用
- ✅ **P1 迁移真实调用链**：`credential-migration-run.ts` + `-runner.ts` + `-verify.ts`；
  计划类型**不含秘密**，值只在执行瞬间读取；快照 → 执行 → 重读验证；单行失败保留明文，
  重跑幂等；设置面板有入口且需显式点击
- ✅ **P2 Store 刷新**：`addHost`/`updateHost` 保存后回读数据库，Store 持有真实引用；
  「新建→保存→立即连接」有测试
- ✅ **P2 损坏引用 fail-closed**：`parseCredentialRef` 三态；损坏引用挂在
  `credentialRefProblem` 上并在接触 Vault 前拒绝
- ✅ **P2 SSH Key 闭环**：新增 `ssh_keys.credential_ref` 列；keychain 新增
  「显示/复制私钥」（按需读 Vault）；`updateSSHKey` 改为固定 SQL + CASE 标记
- ✅ **独立审查修复的三个 P1**（审查代理未参与开发，给出 VERDICT: PARTIAL）：
  DEFECT-1 损坏引用在真实连接路径 `withResolvedCredential` 上没有 fail-closed（原测试
  直接调 `resolveSessionCredential`，**测试绿而生产路径红**，与 Phase 10 的 P0-1 同形）；
  DEFECT-2 SSH Key 部分更新会永久丢失未重输的那一半，且**原测试把这个错误状态断言成了
  正确结果**；DEFECT-3 导入迁移硬编码版本 1 会覆盖在用凭据（Merge 模式下本地主机仍指向
  版本 1，用户当前密码从 Vault 静默消失）
- ✅ 门禁：前端 **195 文件 / 1751 项**（含审查后新增 8 项回归）、Rust **381 项**
  （`db_import` 39）、typecheck、ESLint、source-size **623 文件**、cargo fmt 全通过
- 🟡 **SHARE_HOST_CREDENTIAL_PLAINTEXT=PARTIAL**：`team_shared_hosts.host_data` 是第二条
  明文路径（用户显式勾选「包含密码/私钥」且未加密），属既有产品功能，已在 ADR §9.1 声明
- 🟡 **NOT_RUN**：真实 GUI 的 Vault/SSH/Jump/SFTP/IME 验收、三平台真机回归、
  历史 WAL 与备份明文擦除、身份迁移、签名/公证、`RUSTSEC-2026-0459`（不可修，见 §6）
- ✅ **证据已按官方流程重采**：真实矩阵 run `42670402197`（`708f3cc`）三平台全 success，
  指纹 **`0fc777fe…`**（旧 `22087920…`），六份 JSON + manifest + 七个原始日志入库，
  `check-verification-evidence.mjs` **0 problem**；未手改旧 manifest
- ✅ **CI**：run `42739526802`（`b8dc716`）11/11；`7169fe3`/`424429e`（仅文档）的
  run 同样 11/11。Ubuntu/Windows 曾因 crates.io 下载 `moxcms` 的 `SSL_ERROR_SYSCALL`
  首次失败，重跑通过，与代码无关
- 📋 `PHASE10_1_SECURITY_VERDICT=PARTIAL`（13 个凭据门禁 12 PASS / 1 PARTIAL，另有三类
  NOT_RUN）、`DAILY_DRIVER_READY=NO`、`TABBY_REPLACEMENT_READY=NO`
- 📋 详见 `docs/phase10/10-credential-boundary-adr.md`、`docs/phase10/11-phase10-1-report.md`

### Phase 10.1.1 - Credential Lifecycle Regression Closure ✅ 已合入（PR #25 → `3deebb4`）

Phase 10.1 合入后的独立审查，目标是**生命周期**而非写入边界。每个结论都由另一个
独立 agent 逐条**尝试推翻**。

- ✅ **WP2 Import Prepare 阶段不补偿自身写入（CONFIRMED）**：`migrateSecretToVault`
  在调用方 `try` 之外，`bound` 只在整行成功后 push。准备阶段任何失败都留下无人回收
  的密文，调用方 `catch` 根本不进入。改为逐 kind 记录并自行补偿
- ✅ **WP3 版本解析猜数（CONFIRMED）**：题设说固定 `10000`，核实发现**那是死代码** ——
  `select()` 把查询失败转成 `[]`，`try/catch` 几乎进不去，而 `[]` 解析为「无引用」即
  **版本 1**（最可能正在使用）。改用 `selectStrict`，读失败与损坏引用一律拒绝
- ✅ **损坏引用的写入路径未 fail-closed（WP4 复审发现）**：mapper 交付
  `credentialRef: null` **加** `credentialRefProblem`，`updateHost` 只看前者 →
  选版本 1、覆盖密码、私钥仍在 vault 但无法寻址。这是 DEFECT-1 在写侧的镜像
- 🟡 **WP1 Host 部分秘密更新（CONFIRMED 函数级 / DISPROVED 可达性）**：`persistHostSecrets`
  确实会丢未重输的 kind，并已参照 `persistKeySecrets` 修复；但**两处 `HostDialog`
  入口都没传 `host` prop**，编辑已有主机的 UI 在 main 上根本没有接线 ——
  原报告「真实 UI 链路可达」的说法被独立复审推翻并已更正
- 🔴 **`HOST_EDIT_UI_WIRED=NO`**：组件、i18n、`updateHost` 全都写好了，唯独入口没接线。
  用户今天无法编辑已保存的主机。这是 Phase 10.2 必修项，不是本轮范围
- ✅ 门禁：前端 **198 文件 / 1776 项**、service 468 项、Rust **381 项**、typecheck、
  ESLint、source-size **624 文件**、证据门禁 **0 problem**（重采 run `42773465085`）
- ✅ 最终 CI（`a21df15`）**11/11 success**；squash 合并为 `3deebb4`，main 上证据门禁
  与 source-size 复验通过
- 🟡 **NOT_RUN**：真实 GUI 的 Vault/SSH/Jump/SFTP/IME、三平台真机、历史 WAL 擦除、
  跨进程并发导入（单实例 + 运行时锁使其不可达，但**没有测试证明**）
- 📋 详见 `docs/phase10/12-phase10-1-1-report.md`；ADR 补 §5.1（supplied ∪ current）、
  §6.0（写侧损坏引用守卫）、§6.1（版本号不可猜）、§9.0（准备阶段自补偿)
- 📋 过程记录：本轮自己引入并修复过一次 `source-size` 违规（`hosts.ts` 316 行），
  教训是**改完代码要先跑全部门禁再看 CI** —— 源码改动会让证据失效，任何补丁都
  再触发一轮重采

### Phase 10.2 - Host Management Completion & OpenSSH Import ✅ 已合入（PR #27 → `5a24f9b`）

**A1 主机编辑入口（`HOST_EDIT_UI_WIRED=NO → PASS`）**
`HostDialog` 收 `host`、`updateHost` 完整实现，但所有渲染点只传 `open`/`onClose`，
卡片菜单只有复制/分享/删除。本轮接线：`HostCardActions` 加「编辑」（与删除分两项）、
`MobileHostCard` Sheet 加编辑、三种卡片变体（grid / list / mobile）全部接线、
`hosts` 视图持有 `editingHost`。list 变体从单 button 改为 div 包裹（button 内不能嵌 button）。
10 项组件测试先红后绿：菜单项与键盘可达、三变体、移动端、对话框带已有值、保存走
`updateHost` 而非 `addHost`、保留收藏/组/标签、空秘密不触发 vault、失败保留输入。

**A2 Vault 首次使用**
保存被 Vault 拒绝时，对话框保持打开并就地渲染 `VaultRecovery`：`uninitialized` → 创建、
`locked` → 解锁、`unusable` → 不给假按钮。创建/解锁成功后**自动重试同一 payload**，
用户不必重填。非 Vault 失败（如 database is locked）不显示该面板。5 项测试。

**B1 OpenSSH 导入向导（`OPENSSH_IMPORT_UI_READY=PASS`）**
此前工具栏只有一个 disabled 占位项。新增完整链路：选文件/粘贴 → 读取 → 解析 →
预览（新建/重复/无法导入/警告）→ 勾选 → 导入 → 逐项结果。预览阶段不写任何东西；
重复项默认不勾选；逐项失败单独汇报；空配置报「没有找到主机」而非「导入 0 台」；
粘贴路径完全不碰文件系统。导入走与手动保存相同的 `addHost`，没有第二套写入路径。
17 项测试。拆分为 `import-source` / `ssh-config-file` / `use-open-ssh-import` /
`open-ssh-import-dialog` / `import-candidate-list`。

**B2 IdentityFile（P0 语义修复）**
`materialiseImport` 把 `identityFile` 路径写进 `privateKey`，而该字段在其余所有路径
表示 PEM 内容、被原样交给 SSH 层 —— 产出「导入成功但认证失败」的主机。
修复贯穿整条链路：`Host.identityFilePath` → schema 列 + 迁移 → mapper → SQL 写入 →
连接层守卫（遇 `identityFilePath` 明确拒绝，**不在连接时隐式读任意文件**）。
4 项测试；**一条旧测试原本把缺陷断言成正确行为**（`expect(privateKey).toBe('~/.ssh/id_ed25519')`），
已更正。

**B3 ProxyJump（P0 语义修复）**
`proxyJump` 是别名（`bastion`），`jumpHostId` 是内部 id。写别名进去生成指向不存在
主机的引用并静默丢掉跳板要求。修复为两遍解析（先收集本文件全部别名，再解析引用），
解析不到标 `invalid` 并同时写 warnings。支持 `alias` / `user@alias` / `alias:port` /
`user@alias:port`；逗号跳板链明确不支持而非半解析。3 项测试。

**门禁**：前端 **204 文件 / 1815 项**、typecheck、ESLint、source-size **631 文件**、
bundle budget（total 607→624 KB，initial 仅 +0.16 KB，增长全在 lazy chunk）；
证据重采 run `42793219061` 门禁 0；CI **11/11**。

**同一类错误犯了两次**：漏跑 `source-size`（10.1.1）与漏跑 `build:budget`（本轮），
都是「改完代码没跑全部门禁就等 CI」。两次都由 CI 抓到，两次都在修复后又触发一轮
证据重采。**改完必须本地跑完 build:budget + check:source-size + lint + typecheck + 测试。**

**文档**：`docs/phase10/13-phase10-2-security-ledger.md`（四态分离、两条不可修
advisory、并发仍 NOT_VERIFIED）、`docs/phase10/14-phase10-3-tabby-replacement.md`
（能力矩阵、10 项 NOT_RUN、7 天 Scorecard 模板、人工验收步骤）。

**未执行（全部需要真实 GUI / sshd / 硬件）**：`VAULT_REAL_E2E`、`SSH_VAULT_REAL_E2E`、
`JUMP_HOST_VAULT_REAL_E2E`、`SFTP_REAL_E2E`、`OPENSSH_IDENTITYFILE_REAL_CONNECT`、
`OPENSSH_PROXYJUMP_REAL_CONNECT`、`SHELL_KEYBOARD_COMPATIBILITY`、`GUI_IME`、
`TERMINAL_SESSION_LIFECYCLE`、`WORKSPACE_RESTORE`、`CROSS_PLATFORM_RUNTIME_QA`、
`DAILY_DRIVER_7DAY_SCORECARD`。`DAILY_DRIVER_READY=NO`、`TABBY_REPLACEMENT_READY=NO`。

### Phase 10.3 - 真实可达性审查与链路闭环 ✅ 已合入（PR #29 → `cc96381`、PR #31 → `d60ae78`）

**WP0 审查方法**：五个独立 agent 各追一条链路，从 UI 入口走到实际效果，逐跳给
`file:line`。**五条链路里三条在审查前不可用。** 这推翻了 Phase 10.2 记录的 B2/B3
两项 PASS —— 它们在入口层成立、在效果层断链。

**五处产品 P0（全部先红后绿）**

1. **`identityFilePath` 守卫从未执行**：它在 `terminal-launcher.ts:41` 的
   `if (ref === null || …) return host` **之后**调用的 resolver 里。导入的主机恰好
   `credentialRef` 为 null，被原样返回，launcher 继续用空私钥开会话。**与 10.1 的
   DEFECT-1 同一形状**（守卫存在、有单测、真实入口在它之前返回）。守卫已上移。
2. **`addHost` 丢弃导入计划生成的 id**：`materialiseImport` 派生
   `import-<host>-<port>-<user>` 并让 `jumpHostId` 指向它，但 `addHost` 无条件
   `generateId()` —— 每条导入的 ProxyJump 指向不存在的行。现有测试没抓到，因为它在
   `materialiseImport` 返回的数组内部比较（数据库写入前当然相等）。
3. **ProxyJump fallback 返回不会插入的候选**：fallback 含 `duplicate` 候选，而
   `materialiseImport` 只输出 `create`。**两处都要改**：`byNameOrHost` 拆成
   `byNewCandidate` + `bySavedHost`；`byAlias` 也要跳过 duplicate，否则别名路径绕过修复。
4. **切换认证方式带旧凭据**：`persistHostSecrets` 的结转逻辑对「部分更新」对、对
   「切换方式」错。password→key 把旧账号密码并入新版本，SSH 层把它当作**私钥口令**；
   key→agent 走 `COALESCE` 保留旧引用且无 UI 可清理。修复为只在**确实发生切换**时
   丢弃属于旧方式的 kind（不按当前 authType 一刀切 —— `key` 下的 `password` 是私钥口令）。
5. **「包含密码」共享零个秘密**：`if (includePassword && host.password)` 在 10.1 之后
   **永远为假**（秘密在 Vault），分享零个秘密却 `toast.success`。**比明文共享更糟** ——
   同事以为拿到了。新增 `share-host-secrets.ts` 按引用从 Vault 读；同时移除「未加密则
   带警告共享明文」的分支。

**两处我引入的缺陷（由门禁与 CI 发现）**
6. `IdentityFileNotice` 的 `scrollIntoView` 未捕获异常 —— 全量测试 `Errors 1` 单独一行，
   断言全绿。**第一次看到时判断「上轮也有所以无害」是错的。**
7. E2E fixture 用 `os.tmpdir()`，Linux runner 上是 `/tmp`（1777）被 sshd 的
   `StrictModes` 拒绝 —— 本地过、CI 挂。改用 `$HOME` 下的私有目录，不改 fixture 的
   安全配置、不加「CI 上跳过」的旁路。

**真实 sshd E2E（复用既有 `scripts/terminal-smoke-sshd.mjs`，不新建 Harness）**

| 文件 | 覆盖 |
| --- | --- |
| `ssh-real-connect.e2e.test.ts` | IdentityFile 读入内容→`ssh -i`→真实登录；路径自身当密钥→失败；Two-hop ProxyJump 各用各的凭据；Bastion 不可达不降级直连 |
| `vault-ssh-real.e2e.test.ts` | `SessionCredentialResolver` 输出→真实 sshd 登录；版本不匹配不回退旧代；锁定拒绝而非空登录；解密失败 vs「没有」被区分；引用未列的 kind 绝不返回 |

**门禁**：前端 211 文件 / 1841 项（无未捕获错误）、Rust 381、typecheck、ESLint、
source-size **633**、bundle budget 613/624 KB；证据重采 run `42829594709` 门禁 0；
两 PR 的 CI 均 **11/11**。

**判定**：`HOST_EDIT_UI_WIRED=PASS`、`OPENSSH_IMPORT_UI_READY=PASS`、
`SHARE_HOST_CREDENTIAL_PLAINTEXT=PASS`；其余 12 项真机验收 NOT_RUN。
`OPENSSH_IDENTITYFILE_REAL_CONNECT` 与 `OPENSSH_PROXYJUMP_REAL_CONNECT` 保持 NOT_RUN ——
真实 sshd 验证的是「密钥材料可用」，不是「Tauri 应用的 Rust 会话驱动了握手」。

**记录未修（详见 `docs/phase10/15-phase10-3-reachability-audit.md` §7）**：
`clearCredential` 无 UI 入口（产品决策）、移动端无法进 `/vaults` 解锁、Vault 锁定被
归入可重试网络错误（用户看到「等待重试」而非「请解锁」）、`passphrase_encrypted`
无消费方（设计缺口）。

**文档**：`15-phase10-3-reachability-audit.md`（逐跳审查）、
`16-phase10-3-daily-driver-package.md`（7 天验收包、备份恢复、GUI 清单、阻断分级）。

### Phase 10.4 / 10.4.1 - 日用阻断收口 ✅ 已合入（PR #33 → `e234091`）

Phase 10.3 记录的四项「未修」逐条闭合，合并前又做了一次针对性复审。

**10.4 四个工作包**

- ✅ **WP-A Vault 锁定不再消耗重连预算**：`CredentialFailure` 携带 `kind`，
  Classifier 按结构而非文案判断。锁定/未初始化/不可用三种状态各有独立入口。
- ✅ **WP-B 清除凭据 UI**：`updateHost` 自 10.1 起接受 `clearCredential: true`，
  但全仓没有 UI 设置它。用户想「不再存密码」只能删主机、连带丢分组标签。
- ✅ **WP-C 共享空秘密被拒绝**：`shareKindsFor(ref=null, includeCredentials=true)`
  返回 `[]`，整块跳过直接 `toast.success`。勾选「包含密码」却共享 0 个秘密。
  `passphrase_encrypted` 核实后确认 `hosts` 表无 passphrase 列，生产契约无法产生，
  按要求移除产出而非保留无人消费的字段。
- ✅ **WP-D 窄屏 Vault 入口**：侧栏隐藏由宽度驱动，桌面窗口拖窄同样触发；
  More 面板新增 Vaults。
- ✅ 真实 Tauri 应用启动验收（`docs/phase10/17-phase10-4-real-app-launch.md`）：
  隔离 `HOME` 启动 release 二进制、recovery 状态机、bootstrap 链、`hosts` 24 列。

**10.4.1 合并前三项修复**（先红后绿）

- ✅ **清除凭据失败泄漏未处理 rejection**：`void confirm()` +
  `try/finally` 无 `catch` + 调用方 rethrow。先红证据是 vitest `Errors 5`。
- ✅ **Vault 读取失败进入网络重连**：`credential-read-failed` 返回
  `retryable: true`，一次读取失败消耗 5 次重连 + 30 秒计时器（先红：
  `expected 1 times, but got 6 times`）。引入 `TerminalFailureRecovery` 三态
  （`automatic` / `manual` / `after-vault`），只有 `automatic` 允许自动阶梯，
  三处：`start.ts`、`reconnect.ts` 循环、`wake-recovery.ts` host wake。
- ✅ **结构化 kind 未到 UI**：`credentialKind` 已加进 record 与 snapshot，
  但 `use-terminal.ts` 从未读取，header 仍在 `vaultActionFor(errorMessage)` 上
  做字符串匹配，`could not be read` 被映射成 **Unlock**。改为按 kind + status
  决策；`credentialFailureFrom` 不再用 `message.includes` 反推，provider 的
  `state` 作为结构化字段传递。

**本轮自己引入又修掉的三处**

1. `resolveSessionCredential` 的 `if (!resolved.ok) return resolved` ——
   解析器字段叫 `state`、模块叫 `vaultState`，结构相近 **TypeScript 不报错**，
   state 被静默丢弃，所有 Vault 故障在真实路径退化成 `unusable`。
2. `href="#/vaults"` 在 `createBrowserRouter` 下不匹配任何路由，**点击毫无反应**；
   裸 `<a href>` 会整页导航拆掉所有会话。改为保留 `href` +
   `preventDefault()` + `useNavigate()`。
3. source-size 触发三次（`credential-boundary.ts` 352、
   `terminal-pane-header.tsx` 205、`container.tsx` 201），**全部本地发现并拆分**。

**独立审查（未参与开发，逐条尝试推翻）**

| 断言 | 判定 | 处理 |
| --- | --- | --- |
| WP1 | CONFIRMED | — |
| WP2 | PARTIAL | 已补修 |
| WP3 | PARTIAL | 已补修 |

审查找出两处真问题并已修复：`credential-corrupt-reference` **无生产者**
（launcher 对损坏引用抛裸 `Error`，四种损坏仍跑满 5 次退避）；以及**测试未锁住
`recovery` 判定** —— 变异回 `retryable` 后 8/8 仍绿，因为分类器保证两字段对每个
真实失败一致。补 `terminal-recovery-field-contract.test.ts` 用分叉组合
（`retryable: true` + `recovery: 'after-vault'`）钉住契约，三处判定的变异现均变红。

**仍为 PARTIAL**：`credential-missing` 无生产者，兜底分支不可达。保留枚举与 UI
映射（状态真实），**不伪造生产者补测**。

**门禁**：前端 **217 文件 / 1926 项**（`Errors 0`）、Rust **381 passed**、
typecheck、ESLint、source-size **638**、bundle **615.74 / 624 KB**；
证据重采 run `42949968274`（`b561d38`）三平台 success，指纹
**`5caf8efd…`**（旧 `0c43a2f6…`），门禁 **0 problem**；最终 CI `42952974237`
（`0ed6042`）**11/11**。

**判定**：`CLEAR_CREDENTIAL_UNHANDLED_REJECTION=PASS`、
`VAULT_READ_FAILURE_SKIPS_NETWORK_RETRY=PASS`、`CREDENTIAL_KIND_REACHES_UI=PASS`、
`CREDENTIAL_UI_DECIDES_ON_STRUCTURE=PASS`、`VAULT_ACTION_REACHABLE=PASS`；
真实 GUI 的 Vault / SSH / Jump / SFTP / IME / Workspace 恢复全部 **NOT_RUN**。
`DAILY_DRIVER_READY=NO`、`TABBY_REPLACEMENT_READY=NO`。

**停止线**：按任务书，本轮后停止新增 Phase 10.x 功能，下一阶段只做真实 macOS
Daily Driver 验收。详见 `docs/phase10/18-phase10-4-1-pre-merge-review.md`。

### SFTP Integrity & Core Daily Driver RC 🟡 PR #148（待合并）

基线 `main = 11855e6`，分支 `feat/t01-t36-sftp-integrity-rc`。目标是把「机制存在但
没人驱动」的三件事接上生产路径，并在真实环境里验证。

**完整性与校验（T03–T06）**

- `verifyChecksum` 此前**零调用方**：每次上传下载都以 `checksum: undefined` 结束，
  「完成」与「两端一致」在 UI 上不可区分。现在 `done` 之后、槽位释放之后启动校验，
  由 `sftp-transfer-verify.ts` 持有**本次传输自己的 `sessionId`** 取的 claim。
- **真实 GUI 实测发现校验永久停在 85%**（e2e-06，30 秒 12 次采样同值）：两个 Rust
  命令都发 `checksum-start`，后一个 `initChecksum` 把已完成的 `localStatus` 重置。
  修复后 9 ms 完成。`initChecksum` 现在只初始化**事件命名的那一侧**。
- `updateChecksumProgress` 不再覆盖传输的 `bytesDone`（曾是「100 MiB 传完显示
  20 MB」）。判定改为 `checksumVerdict()` 派生五态，`matches?: boolean` 删除。

**Host 与凭据（T10–T12）**

- UPDATE 匹配 0 行时仍删除 Vault 旧版本 → 三条凭据路径都要求行真的命中。
- `select()` 吞错被当成「没有这台主机」→ 凭据决策路径改用 `selectStrict`。
- 两个并发 `updateHost` 都算出同一版本、互相覆盖 → `host-write-lock.ts` 按主机串行化。

**认证错误结构化（T16）**

新增 `authentication_rejected`（终态）/ `authentication_transport_failed`（可重试）/
`host_key_rejected`（终态），按构造点分类；前端 `NON_RETRYABLE_KINDS` 按结构判定，
不再读文案。

**两个会让应用看起来死掉的缺陷**

- 浮层可见性由 CSS 动画承担，而离屏 WebView 不推进动画时间轴：对话框存在、可聚焦、
  `elementFromPoint` 命中它自己，但用户看不到点不到；关闭后全屏 overlay 永不卸载。
  dialog / alert-dialog / dropdown-menu / context-menu / select / sheet 去掉动画类，
  由 `overlay-animation-policy.test.ts` 守护（该守护第一版是空转的，已修）。
- `generate_context!` 让 Cargo 看不见 `dist/`，只改前端的构建会发布上一版 UI；改用
  `tauri-build` 的 `codegen` + `tauri_build_context!`。

**真实环境证据**

| 项 | 结果 |
| --- | --- |
| GUI 上传 3 MiB / 下载 2 MiB（e2e-06，新增） | 双侧 SHA-256 独立计算一致，产品 verdict `verified` |
| Vault 应用链路 | 12/12 PASS，含重启持久化与「日志无秘密」 |
| 真实 sshd SFTP（Rust） | 6/6，含「上传完成后立刻读同一 session」 |
| fixture 路径守卫 | 10 项，修复前 4 红（symlink 可越界写真实目录） |

**门禁**：前端 322 文件 / 2979 项、typecheck、ESLint 0 warning、source-size 768、
Rust 456 + 6、`cargo fmt --check`、GUI 隔离 7/7、fixture 32/34（2 项平台跳过）。

**未修**：dock 300px 下 refresh 不可点（已量到 `elementFromPoint` 被 div 遮挡）；
e2e-03 的 mkdir/rename/delete 后续超时（服务器侧三步已确认真实发生）。两者**在改动前
的 main 基线上同样失败**，不是本回归。

**判定**：`DAILY_DRIVER_READY=NO`（七天真人使用未执行）、
`SIGNED_PUBLIC_RELEASE_READY=NO`（签名/公证/updater 密钥 `BLOCKED_EXTERNAL`）。
详见 `docs/design/terminal-next/21-sftp-integrity-rc-acceptance.md`。

### SFTP GUI 闭合与并发完整性 🟡 分支 `fix/tn-sftp-gui-closure`

基线 `main = e2a2e58`（PR #148 之后）。目标是关掉上一批记录的 SFTP GUI 未闭合项，
并在并发、异常、慢网络下验证数据完整性。

**一个 18 秒的脚手架开销伪装成了产品缺陷**

`e2e-03` 的两个用例长期 FAIL。实测：`waitForClickable` **11 ms** 成功，紧跟的
`elementClick` **18 010 ms** —— 一个按钮不可能「可点」却点 18 秒。根因是
`@wdio/tauri-service` 的 `beforeCommand` 对 `$`/`$$`/`findElement`/`elementClick`
用 `core.invoke` 问窗口状态，而本构建故意不装 `tauri-plugin-wdio`，每次等满 5 秒
（一次运行 69 次）。在 `wdio.conf.mjs` 的 `before` 里调一次 `switchToWindow` 置位
跳过标记即可。

| 指标 | 改前 | 改后 |
| --- | --- | --- |
| `elementClick` | 18 010 ms | **6 ms** |
| e2e-03 | 7 分 8 秒 / 2 失败 | **14 秒 / 11 项全过** |
| 整个 GUI 套件 | ~30 分钟 | **2 分 08 秒** |

没有改任何 `waitUntil` 超时、断言或点击目标。

**T09 dock refresh**：当前 HEAD 不复现「遮挡 div」。命中测试在 1024/1440/2560 与缩放
前后 `topmostIsSelf` 全为 `true`；真实 WebDriver 点击后 `__sftpLoadTrace` 增长且末条
是 `listed <目录> -> 1 entries`。顺带确认 dock 宽度是 `DOCK_WIDTH = 300` 常量、**不可
调整**，所以「在 400/600 px 测 dock」不是用户能做的操作。

**T14 校验能被另一个传输的字节骗过（已修）**：A 写完开始哈希、B 覆盖同一路径，A 读到
B 的内容却给自己发 `verified`。修复是**路径代次**快照（`sftp-transfer-path-generation.ts`），
不是互斥——用户要的是能并发写。key 只有 `remotePath`：第一版含 `sessionId`，实测两个
会话写同一路径时守卫不生效。

**T13/T15**：7 + 7 项，各两个变异验证。篡改/断线在真实 sshd 上验证（8/8）；
隐藏记录不释放 claim、不伪造取消。

**T16**：`scripts/sftp-shaping-proxy.mjs` 用户态整形代理（无 root），自证 6/6；
Rust 传输在 2 MiB/s + 20 ms 下 **8/8 通过**、字节完整性成立。不是 WAN 仿真——
延迟是定时器、断流是 RST。

**T12**：`BLOCKED_EXTERNAL`。`UI elements enabled: true` 但 System Events 对任何
进程 `count of windows` = 0。三平台前置条件见报告 §八。

**隐私**：证据的 `terminal` 与 `command` 两个字段从未走过脱敏，e2e-01/05 带着本机
用户名入库。已补规则（提示符、home 路径）与覆盖（这两个字段），全量扫描 = 0 次。

**门禁**：前端 325 文件 / 2998 项、`scripts/*.test.mjs` **810 项**、typecheck、
ESLint、source-size 769、Rust 456、SFTP command-level 8/8、`cargo fmt`/`clippy` 干净、
GUI 隔离 7/7。

详见 `docs/design/terminal-next/22-sftp-gui-closure.md`。

### Credential Export / Import Preservation ✅ 已合入（PR #35 → `e710369`）

独立于 Terminal Next 设计的一次修复：三条**现在就存在**的凭据引用关联丢失路径。

先区分三种「丢失」，它们的严重程度差一个数量级：

| 类型 | 含义 | 能否恢复 |
| --- | --- | --- |
| 秘密数据丢失 | Vault 密文被删 | 不能 |
| **引用关联丢失** | 密文还在，行上的指针被抹掉 | 手工可恢复 —— **本轮修的就是这个** |
| 导入后需重新绑定 | 跨设备引用失效，属预期 | 重输一次，只需**被报告** |

本轮**没有一处触碰密文、密钥派生或 `vault.json` 条目**。

**1. 导出静默降级为 null**

`export-sanitize.ts` 的 `parseRef` 在引用解析失败时返回 `null` 并继续导出。原注释的
理由是「unreadable 的诚实描述就是 target 无法重新绑定」—— 那句话对「重新绑定」成立，
对文件不成立：导出→导入之后无法区分「这台主机从来没存过凭据」与「存过一个导出方
读不懂的凭据」。**隐瞒它的备份比没有备份更糟。**

同一模块的 **ssh key 侧完全没有 `credential_ref` 字段** —— 每把导出的 key 都声称
自己没有存储私钥材料，即使它有。

这个模块此前**没有任何测试文件**，这是缺陷长期存在的原因。现在 16 项，含 7 种损坏
形态各自的 fail-closed。新增 `ExportIntegrityError`（携带 hostId / reason / provider，
不回显引用原文）。

**2. replace 导入清除目标设备仍可用的引用**

`HOST_UPDATE` / `SSH_KEY_UPDATE` 无条件写 `credential_ref = ?`，而 `imported_ref_arg`
在文件无 bound ref 时给 `SqlArg::Null`。改为 `COALESCE(?, credential_ref)`，并新增
`preserved_credentials` 计数写进报告。**merge 不受影响**（`upsert` 对已存在的行整行
跳过，有测试钉住）。

**3. 读不懂的引用从未被报告**

`rebind_list` 只在能列出 kinds 时才推送 `NeedsRebind`，而未知 provider 与损坏引用
产生的正是空 kinds —— **这些主机从未出现在重绑提示里**。ssh key 侧更严重：那个循环
完全不看 `credential_ref`，只看明文列，而 vault 化的 key 恰恰没有明文列，所以
**最需要重绑的 key 是唯一不会报出来的**。

**4. Rust 接受前端会拒绝的版本**

前端 `MAX_SUPPORTED_VERSION = 1e9`，Rust 侧没有上限。一个「未来版本」写的引用会被
写进列里，然后同一个应用读不了它。Rust 侧加同名常量并在 `parse_bound_ref` 拒绝。

**5. 依赖安全：`RUSTSEC-2026-0486`（范围外改动）**

advisory-db 在 2026-11-11 更新后 `cargo audit` 从 14 条变 15 条，新增 rustix 的
xattr 零长度缓冲区 unsound。**有修补版**（`>= 1.1.6`），升级 `rustix 1.1.4 → 1.1.6`
修掉，未记入基线绕过。这条超出本轮批准范围，理由是不修 CI 必红。

**门禁**：前端 **219 文件 / 1952 项**、Rust **391 passed**（原 381 + 10 项新测试，
全部在真实 SQLite 与真实 `run_import` 上，不是 parse 纯函数）、typecheck、ESLint、
source-size 641、bundle 616.51/624 KB；证据重采 run `43022343598`（`f8ee8bf`）
指纹 **`8e0e3ffd…`**、门禁 0 problem；CI `43027613259`（`1c42090`）**11/11**。

**判定**：

```
EXPORT_UNKNOWN_REF_FAIL_CLOSED      = PASS
MERGE_PRESERVES_EXISTING_CREDENTIAL = PASS
REPLACE_REQUIRES_EXPLICIT_POLICY    = PARTIAL
UNKNOWN_PROVIDER_REBIND_REPORTED    = PASS
SSH_KEY_REFERENCE_SAFE              = PASS
LEGACY_BACKUP_COMPATIBILITY         = PARTIAL
NO_SECRET_IN_EXPORT                 = PASS
REAL_SQLITE_IMPORT_E2E              = PASS
```

**两项 PARTIAL 的理由**：`REPLACE_REQUIRES_EXPLICIT_POLICY` —— 补「确认替换」对话框
比不补更糟（确认清空 = 删可用凭据；确认仍 COALESCE = 对话框是谎言），须先由 UX-2a
的凭据状态机定义语义；已写进 `docs/design/terminal-next/archive/legacy-drafts/01-credential-keychain-vault.md` §8。
`LEGACY_BACKUP_COMPATIBILITY` —— 改新版本无法改变已发布旧版本的解析行为，能证明的
只是「新版本拒绝 version > 1e9」，不是「旧版本安全」。

**过程记录**：本轮漏跑 `cargo fmt --check`，`Rust quality` 由 CI 抓到失败一次
（`f8ee8bf` 修复），与 Phase 10.2 记录过的「改完没跑全部门禁」同类。另两次证据派发
（`43019078326`、`43019864483`）在采集中途因又改源码而取消 —— 正确顺序是「改完 →
跑完全部门禁 → 不再动源码 → 才派证据」。

**同时**：Terminal Next 的 UX-0 设计文档在 PR #34（分支 `design/terminal-next-ux0`），
仍为 Draft，未实施任何代码。

### 发布就绪门禁 ⚠️ 同步、安全与实机证据门禁已闭合；Phase 9.4 冷启动、证据重采与外设实机未闭合

- ✅ `pnpm install --frozen-lockfile` 可重复安装
- ✅ Phase 9.4 本地门禁快照（文档记录）：前端 **152 文件 / 1371 项**、脚本 **385 项**、**563** 个生产文件行数门禁、bundle budget；Rust / Team Server 以 CI 结果为准。Phase 9.4.2 修复后必须重跑并以实跑数字更新
- ✅ **六份验收证据已在 Phase 9.4.2 的真实 runner 重采**：run `41841781191`（sha `ac01091`），源码指纹 **`d14fb1d1…`**，三平台 3/3 success，debug `0eb823fa…`、release `a1cf8181…`，`check-verification-evidence.mjs` 报 **0 problem**；证据与 manifest 已归档，最终 CI `41850097122` 为 **11/11**。**不得修改旧 evidence 让门禁变绿**；任何 `FINGERPRINT_PATHS` 内改动仍需重采
  - 证据绑定**代码身份**而非"最近一次成功"：任何 `FINGERPRINT_PATHS` 内的改动（包括前端恢复链与采样脚本）都会让旧证据当场失效
- ✅ **证据门禁已是真门禁**：`check-verification-evidence.mjs` 此前只能经 `pnpm verify` 抵达，而 CI 里没有 job 调用它，等于自愿遵守。现在它是 `source-size` job（已改名 `Repository gates (source size, evidence, script tests)`）里的阻塞步骤，**无 `continue-on-error`**
- 🔴 **依赖安全：14 条已记录，2 条真实不可修**：`cargo audit` 从 42 条（25 vulnerabilities + 9 unmaintained + 4 unsound + 4 yanked）降到 **13 条（8 + 4 + 1 + 0）**，修掉 29 条；2026-11-09 新增披露 1 条，现为 **14 条（9 + 4 + 1 + 0）**。剩余结构：7 条锁文件残留（不在任何构建图：quinn-proto ×5、rkyv、rsa 0.9.10）；5 条真实但**只在 Linux**（glib、proc-macro-error、zvariant、zbus_names、zvariant_derive，均来自 Tauri 托盘/通知栈，已用 `cargo tree --target` 三平台实测）；**2 条真实、上游无修复**：`RUSTSEC-2023-0071`（rsa 0.10.0-rc.18，Marvin 攻击，`patched = []`，russh 与 ssh-key 精确钉死该版本）；`RUSTSEC-2026-0459`（libsqlite3-sys 0.30.1 捆绑的 SQLite 有 CVE-2026-119375：构造 db + `-wal` 页大小不一致时返回未初始化页缓存内存；修补版 >= 0.39.0，但 sqlx 0.9.0 要求 `<0.38.0`、tauri-plugin-sql 2.6.0 要求 `sqlx ^0.8`，**整条链够不到修补版**）。
  `cargo-audit` job 已从 `continue-on-error: true` 改为**阻塞门禁**，由 `scripts/security-gate.mjs` 以三态退出码裁定（0 全在基线 / 1 有新 advisory 或版本变化 / 2 扫描失败）。门禁键为 `kind|id|crate` + 版本，所以 rsa 的两条不会互相搭便车。台账 `docs/phase9-1/security-advisories.md`，基线 `src-tauri/security-baseline.json`，`src-tauri/deny.toml` 仅作手工参考、**不是 CI 门禁**
  **不得在任何交付材料中声称「生产依赖审计为 0 个已知漏洞」**，也不得把这里的绿读成「没有已知漏洞」——它只表示「没有未记录的 advisory」（详见 `docs/phase9-2/security-remediation.md`）
- ✅ **前端依赖审计已闭合，且它不是「未测量」而是 25 条真实漏洞**（Phase 9.3.1）：Phase 9.2 的 NOT_RUN 结论关于的是**开发机**（本机 npmrc 指向国内镜像），不是项目。对公共 registry 实测为 25 条（1 critical / 12 high / 9 moderate / 3 low），几乎全部经由**我们自己的 `pnpm.overrides`** 把已修复的包钉在脆弱版本上（body-parser / fast-uri / js-yaml / qs / multer / proxy-addr / source-map-js / mysql2）。升级 override 后 `pnpm audit --prod` 报 **No known vulnerabilities found**。新增 `Dependency audit (npm)` CI job（不带 registry 覆盖）。**注意：依赖审计是快照，不是永久性质**
- ✅ 563 个生产源码文件均满足行数限制（Phase 9.4 当前）
- ✅ GitHub Actions CI `41233703193`（sha `3fb006c`）：**9/9 success**；`41230214611`（sha `030fda4`）同为 9/9 success。覆盖前端、Team Server、Team Server 容器、Rust、源码规模门禁与 macOS/Windows/Linux 三平台 Tauri 编译（含安装链与数据保留）。其中 `zsh probe diagnostic` 配置了 `continue-on-error: true`，它的 success **不构成产品门禁**
- ⚠️ **CI `41434168073`（sha `a093fc7`）为 9/10**：除 `Repository gates (source size, evidence, script tests)` 外全部 success（该 job 红的唯一原因是证据还没提交）。证据落盘并推送后需再跑一次 CI 才能看到 10/10；**在该 run 出现之前，不得把这次 CI 记成全绿**。同一 sha 的实机矩阵 run `41434165000` 为 3/3 success（macOS / Linux / Windows）
- 🔴 **CI `41401379387`（sha `84f73b0`）为 failure**：`Team Server quality` 的 `eslint src` 报 `perfectionist/sort-imports`（`client-sync-e2e.pg-spec.ts` 第 20 行 `SharesService` 应排在 `SyncService` 之前）。已在 `84f73b0` 之后的工作树修复并随 `e367e3d` 落地；该 run 其余 8 个 job 全绿
- ✅ **实机矩阵 Linux zsh 已 PASS**：run `41432020659`（sha `e367e3d`）、`41434165000`（sha `a093fc7`）与 `41478709578`（sha `3102093`）的 Linux job 均 success，14 个用例（bash 7 + zsh 7）全绿，含此前超时的 `zsh/readline-history` 360 ms、`zsh/readline-tab` 449 ms、`zsh/pty-resize` 1425 ms。修复是 `3d71988` 的探针夹具 `PROBE_HOME_STARTUP_FILES`/`seedProbeHome()`（Debian `/etc/zsh/zshrc` 的 `compinit` 用 `read -q` 吃掉第一个键入字节，机制见 `docs/phase9/linux-zsh-probe-diagnosis.md`）。**这条绿测的是产品的 shell 注入链，不是「`$HOME` 为空的真实 Debian 新账户也安全」**——那个遗留风险仍未测
- ✅ `.github/workflows/release.yml` 为 macOS（aarch64 / x86_64 各出一个 DMG）、Windows、Linux 的 x64/ARM64 建立原生 runner 分架构打包，共 8 个安装资产 + `SHA256SUMS.txt`，带确定性命名与非空校验；`updater-signed` 模式额外产出逐架构 `.sig` 与唯一 `latest.json`
- ✅ Release `v0.0.1-dev.1`：工作流 `31554163901` attempt 2 全绿，8 个安装包与 `SHA256SUMS.txt` 均非空，GitHub 服务端 digest 与清单一致
- ✅ Release `v0.0.1-dev.2`（2026-10-30T09:54:11Z，draft=false）：**updater-signed 模式**，20 个资产 = 8 个安装包 + 8 个真实 minisign `.sig` + `SHA256SUMS.txt` + `latest.json`。这是目前唯一能自动更新的版本；`latest.json` 只含 4 个平台（darwin-aarch64 / darwin-x86_64 / windows-x86_64 / linux-x86_64），windows-aarch64 与 linux-aarch64 能装不能更新
- ⚠️ Release 工作流通过只能证明对应目标可编译和打包；Windows/Linux/Pageant/PTY/串口交互仍按实机矩阵验证
- ⚠️ 未配置 Apple notarization 与 Windows Authenticode；开发版 DMG/NSIS 必须在 Release 说明中标为未签名/未公证
- ✅ Docker Desktop 29.7.2 + PostgreSQL 16.15 容器生命周期通过：2 个迁移、health/readiness、closed/token/open、非法环境 fail-closed、SIGTERM 退出码 0 与健康恢复均已验证

---

## 当前关键问题

> 详细问题列表请查看 `docs/issue.md`

| #     | 问题                                         | 严重程度     | 优先级 |
| ----- | -------------------------------------------- | ------------ | ------ |
| —     | 🔴 依赖安全：`cargo audit` **13 条**已记录（8 vulnerabilities + 4 unmaintained + 1 unsound + 0 yanked），其中 **1 条真实、三平台、上游无修复**（`RUSTSEC-2023-0071` rsa 0.10.0-rc.18）。`cargo-audit` 已是阻塞门禁。阻塞发布，不阻塞合并。台账 `docs/phase9-1/security-advisories.md` | 🔴 Blocker（发布） | P0 |
| —     | ✅ **六份验收证据已重采并归档**：Phase 9.5.1 因 smoke-only 迁移延迟使指纹变为 `b73c5fd2…`，已用 run `41970525110` 官方重采（commit `225c363`），门禁 0 problem；未手改旧 manifest。任何后续 `FINGERPRINT_PATHS` 改动仍需重采 | ✅ 已闭合 | — |
| —     | ✅ P9.2-9 Linux zsh 探针 **PASS**：run `41432020659` / `41434165000` 的 Linux job 均 success，14 用例全绿（含此前三条）。遗留：空 `$HOME` 的真实 Debian 新账户未测 | ✅ 已闭合 | — |
| 60    | ✅ **macOS 远程冷启动已收口**：G 300/300、第二轮 artifact 300/300（最终 remote 300）、clean 300/300；三个 run 共 **900 样本，0 个最终 local**；隔离/控制组/证据/CI 11/11 均 PASS。仍缺：历史 20% 的 Unified Log、跨版本升级、硬件矩阵、签名、身份迁移 | ✅ 已闭合（冷启动） | — |
| —     | 🟡 **跨版本升级**：Phase 9.5.4 已收紧 stop/quiescence，并以独立 worker 完成 8/8 阶段真实 SIGKILL crash 矩阵与恢复重试；staged restore ENOSPC 已 PASS（隔离卷），备份/迁移/安装 ENOSPC、Windows A→B、app-level Vault、Team Sync 跨版本、updater 运行时、AppImage stock 仍 **NOT_RUN/PARTIAL**。详见 `docs/phase9-5/phase9-5-4-implementation.md` | 🟡 Important（RC） | P1 |
| —     | 🔴 **签名/公证/updater**：Apple notarization、Windows Authenticode、Tauri updater `pubkey` 均 **BLOCKED_EXTERNAL**；updater 运行时下载/安装/重启 **NOT_RUN**；历史 `.sig` 不能替代运行时更新链 | 🔴 Blocker（发布） | P0 |
| —     | 🟡 **身份迁移**：`productName=Termius`、`identifier=com.baicie.termius` 未改；T1–T12 **NOT_RUN/BLOCKED_EXTERNAL**；迁移代码不存在 | 🟡 Important（发布） | P1 |
| —     | ✅ 前端依赖审计已闭合（vuln 25 → 0，新增 CI 阻塞 job）；同步接口与 Share REST 的版本契约统一为 JSON number。详见 `docs/phase9-3/merge-blocker-closure.md` | ✅ 已闭合 | — |
| 57    | 真实 SSH 认证矩阵 ✅ 当前源码（run `41478709578`，sha `3102093`）：debug 11/11、release 8/8、shell 交互 14/14（另 Linux 14 + Windows 5，全矩阵 40 个 probe 用例 0 FAILED） | 🟡 Important | P1 |
| 58    | 物理键盘 30 轮重叠 `a/s/d`、中文 IME、Option/dead key 待人工键入（Ctrl+C、vim、nano、PTY resize、行编辑已在本地 PTY **与真实 SSH** 上自动化覆盖） | 🟡 Important | P1 |
| 21/39 | Windows/Pageant/串口硬件实机矩阵（macOS 与 Linux 的 CI 矩阵已全绿，含 Linux shell-probe 14/14；Windows 只有 PowerShell/cmd 矩阵，Pageant 与串口硬件仍未采） | 🟡 Important | P1 |

---

## 有用链接

- [Tauri 2.x 文档](https://tauri.app/)
- [React 19 文档](https://react.dev/)
- [shadcn/ui 文档](https://ui.shadcn.com/)
- [Tailwind CSS](https://tailwindcss.com/)
- [xterm.js](https://xtermjs.org/)
- [xterm.js API 参考](https://xtermjs.org/docs/api/terminal/classes/terminal/) - 详细 API 文档
- [russh](https://github.com/warpdotdev/russh)
- [russh-keys](https://docs.rs/russh-keys/)
- [russh-sftp](https://docs.rs/russh-sftp/)

---

## xterm.js 开发规范

终端功能基于 xterm.js 实现，**开发终端相关功能前必须先阅读 `docs/xterm.md`**。

### 已集成的插件

| 插件                     | 用途             | 使用方式                              |
| ------------------------ | ---------------- | ------------------------------------- |
| `@xterm/addon-fit`       | 自动调整终端大小 | `fitAddon.fit()` 在容器大小变化时调用 |
| `@xterm/addon-search`    | 终端内搜索       | `searchAddon.findNext()`              |
| `@xterm/addon-web-links` | 链接检测         | 自动检测 URL，点击打开                |
| `@xterm/addon-webgl`     | WebGL 加速       | GPU 加速渲染                          |
| `@xterm/addon-image`     | 图片支持         | 通过六字节序列显示图片                |
| `@xterm/addon-unicode11` | Unicode 11       | 支持新 Unicode 字符                   |
| `@xterm/addon-ligatures` | 连字字体         | 编程字体连字支持                      |

### 常用 API

```typescript
// 终端实例创建
const term = new Terminal({ cursorBlink: true, fontSize: 14 })

// 打开到 DOM
term.open(container)

// 写入数据（支持 VT 序列）
term.write('\x1b[2K') // 清除行

// 事件监听
term.onData(data => sshService.write(sessionId, data))
term.onResize(({ cols, rows }) => sshService.resize(sessionId, cols, rows))

// 缓冲区操作
term.buffer.active.getLine(y).getCell(x)

// 插件加载
term.loadAddon(new FitAddon())
```

### 性能注意事项

1. 大量数据写入时使用流控或批量写入
2. 容器大小变化后必须调用 `fitAddon.fit()`
3. 使用 `term.dispose()` 清理资源

---

## UI 实现参考

开发或还原界面时，**功能与 UI 描述以 `docs/ui/` 目录为准**：

| 文档                                  | 内容                                                                                           |
| ------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `docs/ui/00-design-system.md`         | 主题、颜色、字体、图标、间距、交互状态                                                         |
| `docs/ui/01-layout-and-navigation.md` | 顶栏、侧栏导航、主内容区、工具栏布局                                                           |
| `docs/ui/02-views.md`                 | Hosts、Terminal、SFTP、Logs、Port Forwarding、Known Hosts、Keychain、Snippets 的功能与 UI 说明 |

- 每个视图章节按「功能概述 → UI 组成 → 交互」结构描述，便于直接对照实现。
- 关键词统一（侧栏项、按钮、占位符文案），便于 AI 检索与理解。
- `02-views.md` 末尾有视图与前端路由/组件的对照表。

---

## React Router 使用规范

### 路由结构

项目使用 React Router 6 进行页面路由管理，所有路由配置在 `src/router/index.tsx` 中。

### 布局结构

```
┌─────────────────────────────────────────────────────────────┐
│  TopToolbar (顶栏)                                           │
│  - WorkspaceSwitcher                                         │
│  - Host / SFTP 导航按钮                                      │
│  - 标签页 (MenuTabs)                                        │
├──────────────┬──────────────────────────────────────────────┤
│              │                                              │
│  AppSidebar  │  主内容区 (Outlet)                          │
│  (左侧导航)   │  - Hosts 视图                               │
│              │  - SFTP 视图                                │
│  - Hosts     │  - Terminal 视图                           │
│  - Keychain  │  - Keychain 视图                           │
│  - Port Fwd  │  - Snippets 视图                           │
│  - Snippets  │  - Logs 视图                               │
│  - Known Hosts│  - 等等...                                │
│  - Logs      │                                              │
│              │                                              │
└──────────────┴──────────────────────────────────────────────┘
```

### 路由配置

| 路由            | 组件              | 说明              |
| --------------- | ----------------- | ----------------- |
| `/` 或 `/hosts` | `HostsView`       | 主机列表页面      |
| `/terminal`     | `TerminalView`    | 终端会话页面      |
| `/sftp`         | `SftpView`        | SFTP 文件传输页面 |
| `/keychain`     | `KeychainView`    | SSH 密钥管理      |
| `/port-forward` | `PortForwardView` | 端口转发管理      |
| `/snippets`     | `SnippetsView`    | 代码片段管理      |
| `/known-hosts`  | `KnownHostsView`  | 已知主机管理      |
| `/logs`         | `LogsView`        | 日志查看页面      |

### 添加新视图规范

1. **创建视图文件**: 在 `src/view/` 下创建新文件夹，如 `src/view/example/`

```typescript
// src/view/example/index.tsx
import { ViewContainer, ViewToolbar, ViewContent, ViewHeader, EmptyState } from "@/components/view-container";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ExampleIcon, Plus } from "lucide-react";

const ExampleView: React.FC = () => {
  return (
    <ViewContainer>
      <ViewToolbar className="gap-4">
        <Input placeholder="Search..." className="max-w-xs h-9" />
        <div className="flex-1" />
        <Button size="sm">
          <Plus className="size-4 mr-1" data-icon="inline-start" />
          New Item
        </Button>
      </ViewToolbar>

      <ViewContent className="p-6">
        <ViewHeader title="Example" description="Example view description" />
        {/* Content here */}
      </ViewContent>
    </ViewContainer>
  );
};

export default ExampleView;
```

2. **注册路由**: 在 `src/router/index.tsx` 中添加新路由

```typescript
import { lazy } from "react";
const ExampleView = lazy(() => import("../view/example"));

// 在 routes 数组中添加
{
  path: "example",
  element: warpCom(ExampleView),
},
```

3. **添加导航项**: 在 `src/components/app-sidebar/index.tsx` 中添加导航链接

```typescript
const navItems: NavItem[] = [
  // ... existing items
  {
    path: "/example",
    label: "Example",
    icon: <ExampleIcon className="size-5" />,
  },
];
```

### 路由最佳实践

1. **使用懒加载**: 使用 `React.lazy` 和 `Suspense` 进行代码分割
2. **状态管理**: 标签页和会话状态使用 Zustand 管理，不依赖 URL
3. **布局组件**: 使用 `ViewContainer` 及其子组件保持 UI 一致性
4. **导航链接**: 使用 `NavLink` 和 `useNavigate` 进行编程式导航

### 主题（明暗）

- **单一数据源**：`AppStore.theme`（`light` | `dark` | `system`），启动时由 `app.hydrateFromDatabase()` 从 SQLite `app_settings` 同步。
- **应用到 DOM**：`App.tsx` 根据 `app.theme` 切换 `document.documentElement` 的 `dark` class；`system` 时监听 `prefers-color-scheme` 变化。
- **设置对话框**：修改主题时须同时调用 `app.setTheme()`（立即生效）并在保存时写入 `saveAppSettings`。
- **Toast**：`components/ui/sonner.tsx` 通过 `MutationObserver` 跟随 `dark` class，**不要**依赖未包裹的 `next-themes` `ThemeProvider`。

### 主导航布局

- **顶栏**：`WorkspaceSwitcher` 可使用 `variant="vaults"` 对齐产品参考图；主区为 SFTP 入口 + 会话标签 +「新建标签」；次要入口收入「更多」菜单。
- **左侧栏**：`AppSidebar` 宽度可拖拽调整，像素值持久化到 `localStorage` 键 `terminal.sidebar.width`（约 200–420px）。

---

## 代码质量规范

### 文件大小限制

> **强制要求**: 为了保持代码可维护性，**严格限制单个文件的最大行数**。

#### 行数限制规则

| 文件类型 | 最大行数 | 说明 |
| --- | --- | --- |
| 视图文件 (`view/**/index.tsx`) | **300 行** | 包含大量 JSX 的页面组件 |
| 组件文件 (`components/**/index.tsx`) | **400 行** | 可复用组件 |
| 普通组件 (`.tsx`) | **200 行** | 其他 React 组件 |
| 工具/服务文件 (`.ts`) | **300 行** | 纯逻辑文件 |

#### 拆分触发条件

当文件接近或超过限制时，**必须**进行拆分：

- 单个组件超过 **150 行** → 考虑拆分内部子组件
- 单个文件超过 **300 行** → 必须拆分
- 文件内存在 **独立对话框/弹窗** → 拆分为独立文件
- 文件内存在 **可复用列表项组件** → 拆分为独立文件
- 同一文件中存在 **多个功能区域** → 按功能拆分

#### 拆分目录结构规范

```
src/view/example/
├── index.tsx           # 主视图 (导入子组件，组合布局)
├── components/         # 该视图专用的子组件
│   ├── toolbar.tsx    # 工具栏组件
│   ├── list.tsx       # 列表组件
│   ├── dialog.tsx     # 对话框组件
│   └── card.tsx       # 卡片组件
└── hooks/              # 该视图专用的 hooks (可选)
    └── use-example.ts
```

#### 拆分示例

**拆分前 (单文件，500+ 行)**:

```tsx
// src/view/settings/index.tsx
const SettingsView = () => { /* 500+ 行代码 */ }
const SyncSettings = () => { /* 同步设置 */ }
const StorageSettings = () => { /* 存储设置 */ }
const ExportDialog = () => { /* 导出对话框 */ }
```

**拆分后 (多文件，每个 <300 行)**:

```tsx
// src/view/settings/index.tsx
import SyncSettings from './components/sync-settings'
import StorageSettings from './components/storage-settings'
import ExportDialog from './components/export-dialog'

const SettingsView = () => {
  return (
    <>
      <SyncSettings />
      <StorageSettings />
      <ExportDialog />
    </>
  )
}
```

#### 已有文件待拆分清单

> ✅ 所有文件均已拆分至限制以内（2026-08-19 自动门禁覆盖 462 个生产源码文件）

| 文件 | 原行数 | 限制 | 当前行数 |
| --- | --- | --- | --- |
| `view/teams/index.tsx` | 1583 | 300 | 273 ✅ |
| `view/settings/index.tsx` | 1203 | 300 | 163 ✅ |
| `components/settings-dialog/index.tsx` | 1221 | 400 | 283 ✅ |
| `components/snippet-manager/index.tsx` | 778 | 400 | 311 ✅ |
| `view/hosts/index.tsx` | 876 | 300 | 208 ✅ |
| `view/snippets/index.tsx` | 828 | 300 | 242 ✅ |
| `view/keychain/index.tsx` | 801 | 300 | 237 ✅ |
| `components/host-list/host-dialog.tsx` | 609 | 200 | 198 ✅ |

---

### 移动端适配规范

> **强制要求**: 所有新增或修改的视图和组件**必须**同时支持桌面端和移动端。

#### 响应式断点

```typescript
// 断点定义
sm:  640px  // 小平板、手机横屏
md:  768px  // 平板
lg:  1024px // 桌面
xl:  1280px // 大桌面
```

#### 必须适配的元素

##### 1. 布局适配

| 元素 | 桌面端 | 移动端 | 适配方式 |
| --- | --- | --- | --- |
| 侧边栏 | 固定显示，可拖拽调整宽度 | 隐藏，通过汉堡菜单触发 | 使用 `AppSidebar` 组件 |
| 表格 | 多列完整显示 | 单列或卡片列表 | 使用响应式表格或 Cards 替代 |
| 表单 | 多列布局 | 单列堆叠 | 使用 `grid grid-cols-2` → `grid-cols-1` |

##### 2. 组件尺寸适配

```tsx
// 桌面端
<Button className="px-4 py-2">Action</Button>

// 移动端
<Button className="px-3 py-1.5 text-sm">Action</Button>

// 响应式写法
<Button className="px-3 py-1.5 sm:px-4 sm:py-2 text-sm sm:text-base">
  Action
</Button>
```

##### 3. 移动端专用组件

项目已提供以下移动端适配组件：

| 组件 | 用途 | 使用场景 |
| --- | --- | --- |
| `Sheet` | 底部弹出面板 | 工具栏操作、筛选面板 |
| `ResponsiveDialog` | 响应式对话框 | 表单编辑、确认操作 |
| `FAB` | 悬浮操作按钮 | 移动端快速添加 |
| `MobileToolbarSheet` | 底部工具栏 | 替代顶部工具栏 |

##### 4. 移动端适配检查清单

> **开发任何新功能时，必须检查以下所有项**：

- [ ] **侧边栏**: 是否使用 `Sheet` 实现移动端抽屉菜单？
- [ ] **长列表**: 桌面端表格在移动端是否改为卡片列表？
- [ ] **表单布局**: 是否使用 `grid-cols-1 md:grid-cols-2` 等响应式布局？
- [ ] **按钮尺寸**: 是否同时适配移动端小尺寸 (`h-8`, `text-sm`) 和桌面端 (`h-10`, `text-base`)？
- [ ] **对话框**: 是否使用 `ResponsiveDialog` 替代 `Dialog`？
- [ ] **操作入口**: 移动端是否有快速操作入口（如 FAB）？
- [ ] **触摸区域**: 可点击元素是否至少有 `44×44px` 的触摸区域？
- [ ] **间距调整**: 移动端内边距是否使用 `p-3` 或 `p-4`，而非 `p-6`？
- [ ] **文字截断**: 长文本是否使用 `truncate` 和 `line-clamp-*`？

##### 5. 响应式布局示例

```tsx
// ✅ 正确：完整的响应式布局
const HostCard: React.FC<{ host: Host }> = ({ host }) => {
  return (
    <div className="p-3 sm:p-4 rounded-lg border bg-card">
      {/* 移动端单列，桌面端双列 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <h3 className="font-medium truncate">{host.name}</h3>
          <p className="text-sm text-muted-foreground truncate">
            {host.username}@{host.hostname}
          </p>
        </div>
        {/* 桌面端显示详情，移动端隐藏 */}
        <div className="hidden sm:block">
          <p className="text-sm">{host.port}</p>
        </div>
      </div>
    </div>
  )
}

// ❌ 错误：没有移动端适配
const HostCard: React.FC<{ host: Host }> = ({ host }) => {
  return (
    <div className="p-6 rounded-lg border">
      <h3>{host.name}</h3>
      <p>{host.username}@{host.hostname}:{host.port}</p>
    </div>
  )
}
```

##### 6. 移动端对话框示例

```tsx
// ✅ 使用 ResponsiveDialog
import { ResponsiveDialog } from '@/components/ui/responsive-dialog'

const MyEditDialog: React.FC<Props> = ({ open, onClose }) => {
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onClose}
      header={<DialogTitle>Edit Item</DialogTitle>}
      footer={
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave}>Save</Button>
        </div>
      }
      mobileHeight="85dvh"  // 移动端全屏
      desktopWidth="sm:max-w-md"  // 桌面端居中
    >
      <div className="space-y-4">
        {/* 表单内容 */}
      </div>
    </ResponsiveDialog>
  )
}

// ❌ 避免使用原生 Dialog 处理复杂表单
const BadDialog: React.FC<Props> = ({ open, onClose }) => {
  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="p-6">
        {/* 移动端会溢出或样式错乱 */}
      </DialogContent>
    </Dialog>
  )
}
```

---

## shadcn/ui Skill

项目已配置 shadcn/ui skill，位于 `.agents/skills/shadcn/`。详细规范请参考该 skill 文件。常用命令：

```bash
# 添加组件
npx shadcn@latest add button card dialog

# 查看组件文档
npx shadcn@latest docs button dialog select

# 搜索组件
npx shadcn@latest search @shadcn -q "sidebar"
```

---

_更新 2026-11-29 (DDQ13/15/16，PR #188 **已合并为 `e0a4d149`，CI 19/19 全绿**（含三平台 GUI E2E 与 `required`）：**DDQ16 重连设置有 GUI 了** —— 审计原话「产品里没有任何 GUI 控件写 `reconnectBaseDelayMs` / `reconnectMaxAttempts`」，两个键只有读取路径没有生产者。查证时另发现三处：`App.tsx` 同一段注释重复两遍且 `applyReconnectSettings` 在四个 `await` 之后（启动工作区恢复并行，恢复的远程标签可能在策略落地前重连）；类注释写「a ladder already walking reads `this.policies.get()` fresh each time」而 `run()` **只在开头读一次** —— 这句注释正是 DDQ16 最后一问的答案，照它答会答错，同一不实声明在 holder 里还有一份副本。现在 ladder **逐级**重读策略但 `attempts` 仍在开头读一次（延迟中途改是用户要的；次数中途改会让最终报告的 `attempts` 取决于写入时机）。两处变异各自变红。**DDQ15 用户备份** —— 快照机制都在但**没有用户能触发的入口**；新增 `backup_database_now` 复用 `VACUUM INTO`+读回校验，不建迁移标记（那个标记启动时会被读作「迁移被中断」），快照校验通过后才复制 `vault.json`；实测快照权限 `0644 → 0600`（快照是整份库，没跑凭据迁移的机器上 `password` 列仍是明文，旁边 vault 是 0600），变异验证；**导出丢 `identity_file_path` 是 P0**：从 `~/.ssh/config` 导入的主机没有凭据也没有密钥材料，这条路径是它全部认证方式，丢掉后导出→导入得到连不上的主机且不进重绑报告（报告以 `credential_ref` 为键）。七天试用文档三处照做会丢数据已修正（只复制主文件丢 WAL 已提交事务、说 vault 同目录——`terminal.db` 在 `app_config_dir()` 而 `vault.json` 在 `dirs::config_dir()/terminal/`，macOS 上恰好同目录而 Linux/Windows 上不是、导出路径写错页签）。**DDQ13 Windows NSIS 适配器**已实现并接进 CI，**隔离裁定在第一次安装之前**，共享 runner 上预检正确拒绝就记 NOT_RUN 并立即返回。第一次真实 CI 运行就抓到我自己引入的缺陷：隔离报告写到了它要保护的 profile 里，预检以 `REFUSED_UNSAFE_OUTFILE` 正确拒绝 —— 已改为写 `workRoot` 下，并把「没有报告」记 FAIL、「被拒绝」记 NOT_RUN 分开。**一并修掉两个「绿了但没测到东西」**：`e2e-09` 的 100 轮 GUI 工作 **从未真的发生**（`browser.keys(['Meta','k'])` 在这个 build 上打不开面板，`ddq08` 已实测记录；那 100 轮实际是向没反应的和弦按 Escape 再读行数，与 `ddq12` 回显缺陷同形），改为派发真实事件并每轮断言面板开/关且写进证据；`e2e-02` Linux 列数滞后按失败文档自己列的方向 3 第三次尝试，改读 `terminal.cols`（前两次失败原因保留在 48 号文件）。**DDQ17–DDQ20 交付四份文档**：七天试用准备包、Day 1–7 共 43 条人工清单（中文 IME / dead key / 物理键盘重叠标注为无法自动化）、缺陷分级与版本冻结流程、十项分开判的最终 RC。**更正 32 号报告的 RC19 矛盾**（§五写 NOT_RUN，§六的表写「已完成」；实际是截图已采集、清单未产出，判 PARTIAL，历史文字保留）。判定：`NATIVE_GUI_ACCEPTANCE=PARTIAL`、`WINDOWS_INSTALL_UPGRADE=NOT_RUN`（从「适配器不存在」变成「环境不可得」）、`MANUAL_KEYBOARD_ACCEPTANCE`/`MANUAL_7DAY_ACCEPTANCE=NOT_RUN`、`CORE_DAILY_DRIVER_READY=NO`、`SIGNED_PUBLIC_RELEASE_READY=NO/BLOCKED_EXTERNAL`。门禁：前端 353 文件/3221 项、Rust 450、scripts 1028、source-size 799、bundle 665.86/667 KB、clippy+fmt 干净。**证据门禁红且预期内**（`packages/frontend/src` 在 `FINGERPRINT_PATHS` 内，`3cfd2c24…` → `7dec5bd7…`），未手改旧 manifest、未放宽门禁，需在本分支 head 上重采)

_更新 2026-11-13 (Release Engineering，Draft PR #43，`RC_READY=FAIL`：**灰屏根因确证** —— `tauri-2.12.5/build.rs:253` 是 `let dev = !custom_protocol;`，而本 crate 的 `[features]` 从来没有 `custom-protocol`，于是裸 `cargo build --release` 以 dev 模式编译、不嵌入 `frontendDist`、JS 从不执行。判据是二进制里的 JS 引用数：旧 `tauri build` 产物 102 个、旧裸 `cargo build` **0 个**、加 `--features custom-protocol` 后 102 个。修复的默认 feature 仍为空，`pnpm tauri build` 本就会加它，CI/发布行为不变。**修复暴露一条被掩盖的构建依赖**：`--all-features` 含该 feature 后 `generate_context!` 会真的读 `../dist`，而 `Rust quality` 从不构建前端 → `proc macro panicked: frontendDist ... path doesn't exist`；本地复现（移走 `dist/` 即 panic）后在该 job 加 `pnpm install` + `vite build`，不能靠调步骤顺序绕开。**四变体实测**：release 32.80 MiB、strip 26.82（−18.2%）、lto 24.46（−25.4%）、strip+lto **21.54 MiB（−34.3%）**，全部 5/5 前端嵌入；**两条推翻**既有表述 —— LTO 单独优于 strip 单独，且 strip+lto 不是两者相加；仅 macOS arm64 测得。**GUI 四变体全部 PASS**（隔离 HOME + `screencapture -l` 按窗口截图 + `ps` 确认 `/bin/zsh` 子进程），但记下一个陷阱：首次启动有 **8 秒 fallback 空窗**（startup 08:17:56.780 → fallback-opened 08:17:59.977，3.2 s），在窗口内截图会看到「Rail 在、tab 在、终端空白」，极易误判成变体缺陷；必须等过 deadline 并与同条件对照。**真实 SFTP 补上 `PRODUCT_SFTP_E2E=NOT_RUN`**：根因两层 —— fixture 从未写 `Subsystem` 行，且 `authorized_keys` 的 `command=` **劫持所有会话**（含 sftp 子系统请求）；新增 opt-in `enableSftp` + wrapper 交还 `SSH_ORIGINAL_COMMAND`，新测试 3/3（4 MiB 上传 SHA-256 双侧一致），既有 21 项 fixture 测试不变。**符号配对**用 `dwarfdump --uuid` 验证二进制与 dSYM 一致（不匹配的 dSYM 比没符号更糟），四变体 `pairingComplete` 全 true，Linux/Windows 显式 NOT_RUN。**Updater 选策略 A 明确不启用**：占位符不改（已 fail-closed），密钥对其实早已存在（`~/.tauri/terminal-updater.key`，真实 minisign key `2705CA64B67A87D7`），私钥从未入过库；不启用因 OS 层无签名会让更新后 Gatekeeper 拦下。**身份迁移只给方案不执行**：关键发现是 **`vault.json` 不在 identifier 派生路径下**（`vault.rs:939` 用 `dirs::config_dir()/terminal/`），而 `terminal.db`/`backups/`/`instance.lock`/`.window-state.json`/WebKit/Caches 全由 `app_config_dir()` 派生；本机已有**五个** identifier 目录，证明改名什么都不迁移。**六份证据已失效待重采**（`Cargo.toml` 与 `terminal-smoke-sshd.mjs` 都在 `FINGERPRINT_PATHS` 内，`8129680b…` → `b94a26ee…`），未改旧 manifest、未改指纹路径）
_文档更新时间: 2026-11-12 (Terminal Next UX-1b/1c 合入：**UX-1b Connection Explorer**（PR #37 → `fa6d6c8`）—— 搜索/收藏/分组/最近连接，最近连接来自 `connection_logs`（`session.ts` 六条连接路径成功时写入，**零 schema 改动**）而非 `hosts.updated_at`；单面板左栏 `leftPanel = none|explorer|navigation`，测试断言**面板计数 ≤ 1** 而非某个面板存在；INV-5 收敛到 `router/terminal-route.ts`（13 处 `/terminal?tab=` → `terminalTabPath`、5 处 pathname 比较 → `isTerminalPath`，保留深链兼容），`terminal-route-literal-guard.test.ts` 读源码树禁止比较式字面量重新出现；连接路径只有 `useConnectToHost` 一条，测试用真实 hook。**UX-1c Context Dock**（PR #39 → `c134ba5`）—— 右栏 `none|sftp`，与左栏同一套单占位者规则，是 `TerminalByUrl` 的兄弟而非祖先；并修两个**现在就存在**的 SFTP 缺陷：**INV-13** `sftp-container.tsx:31` 原来是 `activeTab?.hostId`，切标签就静默换服务器（删除/重命名/上传都打在面板当前那台上），改为显式 pinned binding + 「跟随当前标签」按钮且不持久化；**INV-14** `use-sftp-remote.ts` 的 cleanup 无条件 `releaseSession()` 而每个传输都带那个 `sessionId`，开面板→上传→回终端→上传半路失败，改为有 running/queued 时交给 watcher、最后一个落地才关。**16 条不变量 16 PASS / 0 NOT_RUN**，三轮唯一一次全闭合；先红后绿分别 1 红 / 4 红。UX-1b/1c 门禁：前端 233→236 文件、2095→2121 项、Rust 391、source-size 663→672、bundle 623.04→624.04/628 KB（预算 624→628 的实测依据写在 `bundle-stats.mjs` 注释里）、CI 均 11/11。过程中自己引入又修掉：UX-1b 的 `loadRecentHosts` 回退 `updated_at` 只有 I/O 层测试才抓得到；UX-1c 把释放逻辑同时放进 effect body 与 cleanup 导致切一次 host 触发 **9 次** SSH 连接（探针定位）。真实 GUI 全部 NOT_RUN（`AXIsProcessTrusted: false`，且会话运行在 Claude 桌面应用内、其窗口全屏覆盖）；`UPLOAD_SURVIVES_DOCK_CLOSE` 自动化能证明的是「会话未被 close」，不是「字节还在流」。历史 2026-11-12 (发布体积：新增**可选** `[profile.release-small]`，默认 `[profile.release]` 完全未覆盖 —— 日常 `cargo build --release`、CI 编译门禁、`pnpm tauri build` 全部保持原成本，只有显式 `--profile release-small` 才付 LTO 代价。macOS arm64 实测三方案：A 原始 **34,373,984 B（32.78 MB）**、B 仅 `strip = "symbols"` **28,108,480 B（26.81 MB，−18.2%）**、C `strip` + `lto = "fat"` + `codegen-units = 1` **22,567,264 B（21.52 MB，−34.3%）**；符号数 80,518 → 494 → 436，`__LINKEDIT` 7,111,008 → 845,504 → 285,024 B。冷构建耗时 A 405s+233s、B 9m01s、C **21m15s** —— **B 的 18.2% 几乎免费（strip 是构建后处理），C 的额外 5.28 MB 要 +12 分钟**。三方案均以 `terminal` 直接运行验证，全部 `db recovery state=Healthy`。**`panic` 保持继承的 `unwind`**：`db_import::writer` 用 `AssertUnwindSafe(..).catch_unwind()` 让 panic 中的导入走同一 ROLLBACK 路径，改 `abort` 会在事务仍打开时杀死进程；`opt-level` 保持 3，因为该二进制承载 PTY/SFTP 数据通路。**采用 strip 的前置条件**：本仓库无任何 dSYM 归档流程，一旦上线崩溃将永久失去符号化能力，决策时必须同时决定归档未 strip 的二进制或 dSYM。**仅 macOS 实测**，Windows/Linux 未构建验证，不得外推。另记录「CleanMyMac 显示 100MB」是三份同名 `Termius.app`（各 33 MB）被按 app 名聚合的结果。详见 [`docs/build-optimization.md`](docs/build-optimization.md) 与 [`docs/build-optimization-measurements.md`](docs/build-optimization-measurements.md)。历史 2026-11-12 (Terminal Next UX-1a「Terminal Workspace Shell」Draft PR #36、**未合并**：新增 46px Activity Rail（只放终端 + 五个日用目的地，复用 `getVisibleNavItems()` 的 primary 层）与 24px StatusBar（只显示有真实来源的值 —— 没有编码字段、没有 shell 名，全应用没有任何一处报告这两个事实），`sidebarVisible` 默认改为 `false`，顶栏精简。复审三项修复，均先红后绿：① 状态栏原来只在 `window.resize` 上报，而分屏拖拽 / 侧栏展开 / 字体缩放三条路径都不经过它（都走 `fitAddon.fit()` → `term.resize()` → xterm `onResize`），改为订阅 `onResize`，补后台 pane 不覆盖、卸载清空、切标签释放旧监听器三条语义，旧实现上 5/10 红；② `WorkspaceLayout` 无版本字段而 `sidebarVisible` 旧默认 `true` 硬编码在三处，老用户升级后旧布局恢复 `true` → Rail 旁再展开 220px 侧栏、终端比升级前还窄，引入 `layoutVersion`（只影响 `sidebarVisible`，`tabId`/`splitGroups`/`activeTabId` 逐字段透传并逐条断言），迁移放在**三个读写边界**（`getWorkspaceLayout`、`readRecoveryJournal`、`restoreLayout`+`sanitize`）而非一处，旧实现上 1/16 与 5/11 分别红；③ 顶栏 SFTP 与 Rail 的 `/sftp` 是同一目的地的第三扇门（上一轮刚写下「同一错误犯了两次」就犯了第三次），改为仅在确实有传输时渲染徽章入口。**这类「一处功能两扇门」的问题，问「能不能用」的测试永远抓不到** —— 新增 `navigation-dedup.test.tsx` 直接数一个目的地有几扇门。门禁：前端 226 文件 / 2027 项（基线 222/1981）、Rust 391、typecheck、ESLint、source-size 648、bundle 618.16/624 KB。16 项不变量 13 PASS / 3 NOT_RUN（INV-5 留 UX-1b，INV-13/14 留 UX-1c）。真实 GUI NOT_RUN（`AXIsProcessTrusted: false`，能截图不能点击/键入）。详见 `docs/design/terminal-next/ux1a-review-fixes.md`。历史 2026-11-11 (Credential Export / Import Preservation PR #35 合入 `e710369`：修复三条现在就存在的凭据引用关联丢失路径 —— 导出把读不懂的引用静默降级为 null（该模块此前零测试）、replace 导入用 NULL 覆盖目标设备仍可用的引用、读不懂的引用从未进入重绑报告。ssh key 侧两个额外发现：导出完全没有 credential_ref 字段、重绑循环完全不看它只看明文列，而 vault 化的 key 恰恰没有明文列。另修 Rust 接受前端会拒绝的引用版本（前端 1e9 上限，Rust 无）。依赖安全：advisory-db 更新使 cargo audit 从 14 变 15，新增 rustix xattr unsound，有修补版，升级 1.1.4→1.1.6 修掉而非记入基线。门禁：前端 219 文件 / 1952 项、Rust 391（原 381 + 10 项新测试，全在真实 SQLite 与真实 run_import 上）、source-size 641、bundle 616.51/624 KB；证据 run `43022343598` 指纹 `8e0e3ffd…` 门禁 0 problem；CI 11/11。判定 6 PASS / 2 PARTIAL（REPLACE_REQUIRES_EXPLICIT_POLICY 与 LEGACY_BACKUP_COMPATIBILITY，理由已写进设计文档，不补语义未定义的对话框）。过程记录：本轮漏跑 cargo fmt --check 被 CI 抓到一次（f8ee8bf 修复），并两次在改源码前就派了证据导致作废 —— 正确顺序是改完→跑完全部门禁→不再动源码→才派证据。同时 Terminal Next 的 UX-0 设计文档在 PR #34，仍 Draft、未实施代码。历史 2026-11-11 (Phase 10.4 / 10.4.1「日用阻断收口」PR #33 合入 `e234091`：10.4 闭合 Phase 10.3 记录的四项未修（Vault 锁定不再消耗重连预算、清除凭据 UI、共享空秘密拒绝、窄屏 Vault 入口），10.4.1 是合并前针对性复审：清除凭据失败泄漏未处理 rejection（先红 `Errors 5`）、Vault 读取失败进入网络重连（先红 `expected 1 times, but got 6 times`）、结构化 credentialKind 未到 UI（`could not be read` 被映射成 Unlock）。引入 `TerminalFailureRecovery` 三态 `automatic`/`manual`/`after-vault`，只有 `automatic` 允许自动阶梯（`start.ts`、`reconnect.ts` 循环、`wake-recovery.ts`）。独立审查判 WP1 CONFIRMED、WP2/WP3 PARTIAL，找出两处真问题：`credential-corrupt-reference` 无生产者（launcher 抛裸 `Error`），以及**测试未锁住 `recovery` 判定**（变异回 `retryable` 后 8/8 仍绿），补分叉契约测试后三处变异均变红。自己引入又修掉三处：`resolveSessionCredential` 静默丢弃 `state`（字段名 `state` vs `vaultState`，TS 不报错）、`href="#/vaults"` 在 `createBrowserRouter` 下点了没反应、source-size 三次违规（全部本地发现）。门禁：前端 217 文件 / 1926 项 `Errors 0`、Rust 381、source-size 638、bundle 615.74/624 KB；证据重采 run `42949968274`（`b561d38`）指纹 `5caf8efd…`、门禁 0 problem；最终 CI `42952974237` 11/11。判定 `CLEAR_CREDENTIAL_UNHANDLED_REJECTION` / `VAULT_READ_FAILURE_SKIPS_NETWORK_RETRY` / `CREDENTIAL_KIND_REACHES_UI` / `CREDENTIAL_UI_DECIDES_ON_STRUCTURE` / `VAULT_ACTION_REACHABLE` 均 PASS；真实 GUI 的 Vault/SSH/Jump/SFTP/IME/Workspace 恢复全部 NOT_RUN，`credential-missing` 无生产者记 PARTIAL，`DAILY_DRIVER_READY=NO`、`TABBY_REPLACEMENT_READY=NO`。按任务书停止新增 Phase 10.x 功能，下一阶段只做真实 macOS Daily Driver 验收。历史 2026-11-10 (Phase 10.3「真实可达性审查与链路闭环」PR #29 合入 `cc96381`、PR #31 合入 `d60ae78`：五个独立 agent 逐跳追踪五条链路，发现三条在审查前不可用 —— 推翻了 Phase 10.2 的 B2/B3 两项 PASS。修五处产品 P0（`identityFilePath` 守卫在 early return 之后从未执行、`addHost` 丢弃导入 id 致 ProxyJump 悬空、ProxyJump fallback 返回不会插入的 duplicate 候选、切换认证方式把旧密码带进新方式当作私钥口令、「包含密码」共享零个秘密却报成功），加两处我引入的缺陷（`scrollIntoView` 未捕获异常被「全绿」掩盖、E2E fixture 的 `/tmp` 在 Linux 被 StrictModes 拒绝）。真实 sshd E2E 9 项复用既有 fixture，不新建 Harness。门禁：前端 211 文件 / 1841 项、Rust 381、source-size 633、bundle budget 613/624 KB、证据重采 run `42829594709` 0 problem、两 PR CI 均 11/11。判定 `HOST_EDIT_UI_WIRED=PASS`、`OPENSSH_IMPORT_UI_READY=PASS`、`SHARE_HOST_CREDENTIAL_PLAINTEXT=PASS`；其余 12 项真机验收 NOT_RUN，`DAILY_DRIVER_READY=NO`、`TABBY_REPLACEMENT_READY=NO`。记录未修四项：clearCredential 无 UI 入口、移动端无法进 /vaults、Vault 锁定被当作可重试网络错误、passphrase_encrypted 无消费方。历史 2026-11-10：Phase 10.2「主机管理收口与 OpenSSH 导入」PR #27 已合入 `5a24f9b`：A1 主机编辑入口接线（`HOST_EDIT_UI_WIRED` NO→PASS）、A2 Vault 首次使用就地创建/解锁并自动重试、B1 OpenSSH 导入向导 UI（`OPENSSH_IMPORT_UI_READY` PASS）、B2 IdentityFile 路径不再冒充 `privateKey`（新增 `identity_file_path` 列 + 迁移，连接层拒绝未导入路径）、B3 ProxyJump 别名两遍解析到候选 id 且不可解析时标 invalid 写 warning。门禁：前端 204 文件 / 1815 项、source-size 631 文件、bundle budget total 607→624 KB（initial 仅 +0.16 KB，增长全在 lazy chunk）、证据重采 run `42793219061` 0 problem、CI 11/11。12 项真机验收保持 NOT_RUN；`DAILY_DRIVER_READY=NO`、`TABBY_REPLACEMENT_READY=NO`。过程记录：同一类错误犯了两次（漏跑 source-size、漏跑 build:budget），都是改完代码没跑全部门禁，两次都由 CI 抓到并各触发一轮证据重采。历史 2026-11-10：Phase 10.1.1「凭据生命周期回归收口」PR #25 已合入 `3deebb4`：独立审查 + 另一独立 agent 逐条尝试推翻。WP2 导入准备阶段失败留下无人回收密文（`migrateSecretToVault` 在调用方 `try` 之外且 `bound` 逐行 push）已改逐 kind 记录自补偿；WP3 版本解析的固定 `10000` 实为死代码（`select()` 把失败转 `[]` → 解析为「无引用」即版本 1），改用 `selectStrict` 并拒绝损坏引用；WP4 复审发现损坏引用的**写入路径**未 fail-closed（mapper 给 `null`+`credentialRefProblem`，`updateHost` 只看前者），已加守卫；WP1 部分更新丢私钥为**函数级真实但生产不可达** —— 两处 `HostDialog` 入口都没传 `host` prop，编辑入口未接线，原报告的「真实 UI 可达」被推翻并更正，记 `HOST_EDIT_UI_WIRED=NO`（Phase 10.2 必修）。门禁：前端 198 文件 / 1776 项、service 468 项、Rust 381 项、source-size 624 文件、证据门禁 0 problem（重采 run `42773465085`）；CI 11/11。本轮自己引入并修复过一次 source-size 违规（`hosts.ts` 316 行），教训是改完代码先跑全部门禁。历史 2026-11-10：Phase 10.1「凭据安全收尾」PR #23 合入 `00643e7`、判定 PARTIAL：Rust 导入 SQL 的秘密列为字面 `NULL`、导入秘密三态策略（`reject` 默认）、源设备引用永不入库、四条导入入口统一、`syncServiceToken` 字段级白名单、版本化 CredentialRef 与 host/ssh-key 命名空间拆分、迁移真实调用链、Store 回读、损坏引用 fail-closed、SSH Key 闭环；独立审查找出并修复三个 P1。门禁：前端 195 文件 / 1751 项、Rust 381 项、source-size 623 文件；证据重采 `0fc777fe…`（run `42670402197`）门禁 0；CI 11/11。`SHARE_HOST_CREDENTIAL_PLAINTEXT=PARTIAL`；真实 GUI/三平台真机/历史 WAL 擦除/身份迁移/签名公证/`RUSTSEC-2026-0459` 仍 NOT_RUN 或不可修。历史 2026-11-09：Phase 10 已合入 `cde1e0c`：凭据边界（hosts 与 ssh_keys 双表）、两轮独立审查（第二次推翻了先前的两项 PASS）、导出双路径白名单、快捷键失败可见、Vault 三态提示；代码冻结点 `57bbe2e`，证据 run `42627456782` 指纹 `22087920…`，CI 11/11。分支与工作区清理强制规范：PR 合并后确认状态再删本地与远端分支、`git fetch --prune` 与 `[gone]` 分支清理、Open PR 分支与验收证据不得删除、临时产物不入库且禁止 `git clean -xdf` 式批量清理。历史 2026-11-06：Phase 9.6.3：标记 v3 事务所有权与逐字节回滚、OS 文件锁 + 进程内互斥、真实双进程 E2E、Team 1/3/5/10 SIGKILL E2E、Windows 19 项恢复测试；E2E `42249215589` 5/5，证据 `42245189022` 指纹 `9bad378d…` 门禁 0；剩余已运行实例并发写入与 Windows reparse/ACL/NSIS 为 PARTIAL/NOT_RUN。历史 Phase 9.6.2：迁移标记 fail-closed（损坏/未知版本不覆盖）、备份失败只回滚本次创建、活动快照 pin、`RecoveryLock` 跨进程锁、前端 `getDb` 门禁前置；Windows runner 实跑 `cargo test --lib db_recovery` 9/9 并修复目录 flush `ERROR_ACCESS_DENIED`；E2E `42189361366` 5/5，证据 `42214762202` 指纹 `c138d564…` 门禁 0；真实双进程 E2E、Team 应用级 SIGKILL、Windows 文件系统矩阵/NSIS 仍 NOT_RUN/PARTIAL。历史 Phase 9.6.1：启动门禁 fail-closed、裁决持久化、标记 v2（Core/Team）、完成校验、备份 canonicalization、Windows 目录 fsync；E2E `42179513200`（`efb96aa`）5/5，证据 `42179506989` 指纹 `3fd0148a…`，门禁 0；历史 Phase 9.6：产品启动 `db_recovery` 状态机、部分迁移自动恢复、脱敏恢复 UI；E2E `42146486221` `product recovery=PASS`，证据重采 `42158238718` 指纹 `47c25a03…`，CI `42160597380` 11/11；Windows NSIS/Vault app-level/TeamSync 跨版本/updater/安装 ENOSPC 仍 NOT_RUN/PARTIAL。历史 Phase 9.5.4：真实独立 worker crash 矩阵 8/8 阶段 SIGKILL + control、恢复重试、精确文件集与 integrity/content 读回；Harness 恢复改为 spawn 同一 worker；修复 `Promise.race` 计时器泄漏；E2E `42030992498` 5/5、CI `42031006776` 11/11 对应 `051f8c6`；独立 worker 接入后 E2E `42035362763` 5/5、CI `42035362783` 11/11 对应 `d4b7759`，macOS runner 报告 `restore crash matrix=PASS`；最终 E2E `42037724319` 5/5、CI `42037724332` 11/11 对应 `df57c0c`（代码 `b069beb`），ubuntu runner 真实执行 ENOSPC 测试 457 ms PASS；Phase 9.5.5 补齐进程树 quiescence：停止前快照后代、退出后 2s 收敛，E2E `42047193259`（`10fffd5`）的 10 份报告四项事实全 PASS（macOS + Linux），CI `42047193385` 11/11；Windows disposable、Vault app-level、Team Sync 跨版本、updater 运行时、备份/迁移/安装 ENOSPC、AppImage stock 仍 NOT_RUN/PARTIAL；详见 docs/phase9-5/phase9-5-4-implementation.md 与 phase9-5-5-implementation.md)_

_历史更新 2026-11-03: (Phase 9.3：bootstrap 的五个配置探测由串行改并发，修掉「一个慢 IPC 饿死其余」——这是 real-machine run `41437956656` 上 `nano-edit`「从未写 result.json」的根因；冷启动测量目录清理改带重试，修掉 `ENOTEMPTY` 假红；6 份证据随 run `41478709578` 重采为指纹 `c4faedfb…`，门禁 0 problem；交付 `docs/phase9-3/bootstrap-probe-starvation.md`)_

_历史更新 2026-11-02: (Phase 9.2：修复同步冲突五处 P0 缺陷并加双客户端真实 PG 回归 80 项；`cargo audit` 42 → 13 条（修 29 条，剩 1 条全平台真实且上游无修复），`cargo-audit` 改为阻塞门禁；证据门禁接入 CI 阻塞步骤并在真实 runner 重采 6 份证据（run `41434165000`，指纹 `365bdee7…`，0 problem）；Linux zsh 探针与 macOS 冷启动由真实 runner 实测通过；交付 `docs/phase9-2/` 八份文档)_

_历史更新 2026-11-01: (依赖升级修掉 2/27 条并记录其余 25 条的卡点；Linux zsh P0 定位到 compinit/read -q 机制但闭合为 NOT_RUN；许可证清单已取得，135 个生产依赖零 copyleft；前端漏洞审计仍 NOT_RUN 且更正了归因——是沙箱 403 而非镜像不支持；6 份实机证据因源码指纹变化失效需重采；撤回「生产依赖审计为 0 个已知漏洞」的错误声明；测试基数对齐 `docs/phase9/final-report.md`；补记实机矩阵 Linux 产品门禁仍失败)_

_历史更新 2026-10-30: (六份实机证据改由 GitHub macOS runner 产出，本机不再弹窗采集，门禁绑定 CI manifest；终端配色预设扩到深 16 / 浅 10 并加对比度门禁；浅色默认主题 solarized-light → github-light；本地终端 Shell Integration 改 ZDOTDIR / --rcfile 静默注入，不再回显脚本；release 为 macOS 分架构 DMG（aarch64 / x86_64 各一份），Nightly 通道已移除；人工验收清单见 docs/manual-acceptance-checklist.md)_
