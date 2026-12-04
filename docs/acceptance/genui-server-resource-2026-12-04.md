# GenUI 服务器资源卡验收记录

日期：2026-12-04　UI：`1f9298b77398a7e05dca328905498041c6327923`
Terminal 验收运行提交：`5c81afa0734b92e17ba7f717d075d8e5d1289983`（干净树，隔离 worktree `terminal-genui-wc`）

实现提交为 `8be63962`；`5c81afa0` 将候选包固定到修复后的
`vendor/genui/ui-1f9298b...`。该验收之后的提交只同步本节记录。

## 合成回放

- 50% → 63%：浏览器 `#/genui` 的备注保持同一输入节点、焦点与选区。
- 刷新：一次点击只产生一次 `refresh_inspector` action。
- 目录：十二种组件可见；同父反向重排保留原 DOM；非法图整条拒绝并保留旧视图；
  未知组件只降级自身，补发有效定义后恢复。
- 挂载故障：注册监听器后工厂抛错，root、子实例与路径订阅全部释放，
  旧节点不能继续派发 action。
- 命令：`pnpm vitest --project ai-browser-e2e --run e2e/ai-browser/genui-resource.spec.ts`
  → 15/15 通过（Chromium、Firefox、WebKit 各 5 项）。

## 真实 macOS 桌面

- 平台：macOS 24.6.0 arm64，WKWebView 605.1.15。
- 命令（`f2fb35c7` 上）：`node scripts/run-gui-e2e.mjs --spec specs/e2e-04-dock-occupants.e2e.mjs`
  （Node 24.16.0，`gui-e2e,custom-protocol`）。
- 结果：6/6 case 通过；spec verdict `PARTIAL`，原因是该文件原有两条声明缺口
  （无模型端点、snippet 由 e2e-05 覆盖），`failures: []`。
- 本机临时 sshd 上，卡片状态 `Collected`，采集时间 `2026/12/4 21:12:01`，
  1 分钟负载 `5.48`，磁盘 `/` 使用 `5%`；Inspector 同源读数同时存在。
- 关闭卡片后 `[data-terminal-canvas]` 与 `.xterm` 仍在，SSH tab 保持
  `Connected`。
- 证据：`e2e/gui/artifacts/e2e-04/e2e-04.json` 与
  `e2e/gui/artifacts/e2e-04/screens/e2e-04-1796389921244.png`；`source.dirty=false`。

## Windows / Linux

本机只有 macOS。`native-gui-e2e.yml` 的 Windows 与 Linux job 是信息性 job；
本次未触发远端 CI，无法确认它们是否在货真价实地执行，也未在本机运行
WebView2/WebKitGTK，因此无法提供这两个平台的真实读数或截图。
阻断为“当前环境无 Windows/Linux 桌面宿主且未触发 CI”，不是产品已通过。

## 已知边界

- 真实 sshd 的 macOS 指标中，内存按既有解析器显示 `N/A`；这是
  `server-inspector.ts` 的既有行为，不伪造读数。
- 本记录不证明 npm 发布、Windows WebView2、Linux WebKitGTK、真实模型端点或任何
  Docker 写操作。
