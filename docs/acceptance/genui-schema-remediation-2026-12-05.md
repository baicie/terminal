# GenUI 复审修复：Terminal 资源卡（当前 Inspector 基线）

日期：2026-12-05　Terminal：`codex/genui-resource@7271f432`
（合并提交 `2199a4cc`；代码候选 `8700dd68`）
（本地资源卡实机证据采集于 `fec054bd`，最终候选的 macOS CI 见下）

## 基线

本实现没有沿用 `f0bdfb04` 的旧 Inspector 接口，而是基于 `main@b98fd879`（#218）
重新移植：

- `InspectorExec` 为 `(sessionId, requestId, probeKind, timeoutMs)`，没有任意
  command 参数。
- 取消按 `requestId`，所以资源卡每次刷新自建请求身份，关闭或切主机只取消
  本次卡片自己的探测。
- 固定 UI 候选 `f3326dfa` 的 11 个 tarball；Terminal 主工作树未被修改。

## 实现

- `ServerResourcePanel` 挂在 AI Dock 结果区，读取当前活动 SSH tab 的后端
  session；无会话时入口置灰并说明原因。
- 资源入口不要求模型。`available === false` 时仍显示本地只读卡片，只是不显示
  AI 请求配置。
- 数据投影沿用既有 `ProbeResult`：内存、磁盘、CPU、负载、uptime、采集时间和
  source 都来自同一份 Inspector 结果；缺失值显示 `N/A`/`—`，不伪造零值。
- 刷新通过 `refresh_inspector` action 触发，宿主同时校验 action 时间窗、
  surfaceId、sourceComponentId 和当前活动 host/session。
- 卡片用固定 `zw-genui-surface` 挂载，宿主持有 controller；卡片关闭时释放
  controller、订阅和当前 requestId。
- `ServerResourcePanel.tsx`、`resource-card-controller.ts` 等文件均在仓库
  200 行门禁内。

## 验证

- `pnpm typecheck`、`vite build`：通过
- 定向测试：`32 files / 257 tests` 通过
- `pnpm audit --prod --registry https://registry.npmjs.org`：
  `No known vulnerabilities found`
- `node scripts/check-source-size.mjs`：906 个生产文件通过
- macOS 24.6.0 arm64 / WKWebView 605.1.15：
  `node scripts/run-gui-e2e.mjs --spec specs/e2e-04-dock-occupants.e2e.mjs`
  - 干净树 `fec054bd`，`source.dirty=false`
  - `6/6` case 通过，`failures: []`
  - 新增真实用例：受保护 SSH 主机上的资源卡状态 `Collected`，
    采集时间 `2026/12/5 22:02:38`，磁盘 `/` `5%`，负载 `5.73`，
    `[data-zw-genui-surface]` 已挂载，诊断为空
  - 关闭卡片后终端 canvas 与 SSH tab 仍存活
  - 截图：`docs/acceptance/assets/genui-macos-2026-12-05.png`
  - 证据：`e2e/gui/artifacts/e2e-04/e2e-04.json`

## 未证明 / 阻断

- Windows WebView2、Linux WebKitGTK：本机无对应桌面宿主；已由 CI 的
  Windows/Linux runner 实测，结果见下节。
- 真实 LLM → Tool Call → SSH 闭环：没有授权模型端点与脱敏 trace；不能把
  确定性 Inspector 读数称为 LLM 闭环。
- 真实桌面双主机切换/同 tab 重连：当前 GUI fixture 只有一个活动 SSH tab；
  请求隔离由 `inspector-owner.test.ts`、`replay.test.ts` 和请求级取消路径覆盖，
  不外推为原生双主机通过。

## 最终候选门禁

最终代码候选 `8700dd68`（固定 UI `f3326dfa`）的 GitHub Actions 结果：

- macOS GUI E2E：SUCCESS，`e2e-04` 资源卡
  `the local resource card reads the active SSH host without a model` 通过，
  run verdict PASS。
- Windows GUI E2E（informational）：资源卡用例通过；真实读数内存 24%、
  磁盘 81%、采集时间 `12/5/2026, 3:05:41 PM`。唯一失败为既有 Inspector
  uptime 用例执行 macOS 专属 `sysctl kern.boottime`。
- Linux GUI E2E（informational）：资源卡用例通过；失败为既有基线问题
  （Inspector uptime 依赖 `/proc/sys/kern/boottime`；`ddq16-reconnect-reset`
  在 `main@b98fd879` 的 Native GUI E2E 已失败），不是本卡片回归。
- Real SSH jump matrix：首次运行仅 `actions/setup-node` 的 post-step 缓存路径
  校验失败；重跑后 SUCCESS（12/12 Rust jump tests、8/8 真实场景、
  `verdict: PASS`、`CURVE NO_LEAK_DETECTED`）。
  https://github.com/baicie/terminal/actions/runs/47532036573
- 合并后 main push CI：Real SSH 首次同样只命中 `actions/setup-node` 的
  post-step 缓存路径错误；重跑后整个 run SUCCESS。
  https://github.com/baicie/terminal/actions/runs/47542815783
