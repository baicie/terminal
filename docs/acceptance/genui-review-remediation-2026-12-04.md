# GenUI 复审修复记录

日期：2026-12-04　UI：`1f9298b77398a7e05dca328905498041c6327923`
Terminal：`5c81afa0734b92e17ba7f717d075d8e5d1289983`

本记录对应 Zeus `docs/internal/compiler-first-generative-ui.md` §7.2 的
P1/P2 条目。没有修改 Core、Terminal 主工作树或有副作用的工具。

## P1

| 条目 | 实现 | 回归 |
| --- | --- | --- |
| UI 挂载中途抛错遗留实例/订阅 | `mountSurface` catch 走统一 `unmountSurface` | 监听器注册后工厂抛错，节点、订阅和 action 均无残留 |
| IPC reject 遗留活动 exec | `session_exec` 以 `try/finally` 回收；`cancelLast` 同步清理集合 | reject 25 次后集合为空；两个并发 exec 精确取消互不影响 |
| Surface 创建失败显示空白卡片 | 卡片显示本地化创建/挂载错误与 Retry，不再保留空边框 | 创建失败可见错误、controller 被 dispose、Retry 可再次尝试 |

## P2

| 条目 | 实现 | 回归 |
| --- | --- | --- |
| 卡片捕获旧 host/session | 宿主注入实时 `readActiveSshTarget`，owner 每次读取重新校验 | 切到 B 后 A 无法再发起刷新 |
| Inspector 只校验 hostId | 同时校验 `hostId` 与 `sessionId` | 同 host、不同 session 的伪造回包显示错误且不渲染读数 |
| action 时间戳仅检查类型 | 解析 ISO、拒绝过期与未来时间，并复核 surface/generation | 旧 DOM action 重放不触发 SSH；新鲜 action 正常执行 |

## 验证

- UI GenUI 包测试：`5/5`。
- Terminal 定向测试：7 个文件、`45/45`。
- `pnpm typecheck`、`pnpm build:frontend`：通过。
- 真实 macOS/WKWebView：`5c81afa0` 干净树，`6/6`，`failures: []`；
  sshd 读数 `Collected`、采集时间 `2026/12/4 21:12:01`、
  1 分钟负载 `5.48`、磁盘 `/` `5%`。

## 仍未覆盖

- Windows WebView2、Linux WebKitGTK：本机无对应桌面宿主，且未触发 CI。
- 真实 LLM → 工具 → SSH 闭环：无授权模型端点与脱敏 trace。
- 这些是环境/授权阻断，不是通过；不能用浏览器 WebKit 或回放替代。
