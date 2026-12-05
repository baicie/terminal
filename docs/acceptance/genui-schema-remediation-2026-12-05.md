# GenUI P1/P2 复审修复与 macOS 复验

日期：2026-12-05

## 候选身份

- UI：`feat/genui-mvp@d5c0b897ee0adea1c799d1f5a91f4b1b573dc494`
  （提交信息 `fix(genui): validate pinned A2UI schema and bound inputs`）。
- Terminal：`codex/genui-wc@4490940ac1e2bd09e291eda57e2ce72e299010a4`
  （候选固定到 `vendor/genui/ui-d5c0b89...`）。
- Terminal 验收工作树 clean；真实运行以 `source.dirty=false` 的
  `70004cf4` 为二进制来源，证据在 `e2e/gui/artifacts/e2e-04/e2e-04.json`。

## 修复项

| 编号 | 本轮实现 | 回归证据 |
| --- | --- | --- |
| P1 官方 Schema | 固定 A2UI 1.0 快照 `07cedd297c...`，提交 `agent_to_renderer.json`、`common_types.json`、Basic `catalog.json` 与 Apache-2.0 LICENSE；用 Ajv 8.17.1 在构建期生成四个 standalone envelope validator，浏览器运行时不编译 schema、不调用 `new Function` | `protocol-limits.spec.ts`：错误字段、非法绑定形状、`unevaluatedProperties` 均由官方 Schema 拒绝；片段绑定 `A2UI_SCHEMA_SNAPSHOT` |
| P1 规模限制 | `GENUI_LIMITS` 统一限制消息字节、JSON 节点/深度、组件数、图深度、children、options、表格行列、日志条数/行字节、图表点数；协议或字段入口返回带路径诊断 | 单测覆盖超字节、超组件、超图深、表格/图表/日志上限；图表极值改为循环计算 |
| P2 Metric.unit | 订阅 `unit` 绑定，解析值写入同一 `metric-unit` 文本节点 | `bindings.spec.ts` 初始 `%` → 更新 `GiB` |
| P2 LineChart.label | 字面值与绑定分流，绑定建立路径订阅 | `bindings.spec.ts` 初始“趋势” → 更新“内存趋势” |
| P2 TextField ready 竞态 | 每次 `bind` 递增绑定代次；异步 `componentOnReady` 回调只接受当前代次，旧代次不再补 listener | `bindings.spec.ts` 旧 ready 不注册 composition listener，新 ready 只注册一次 |
| 包测试入口 | `packages/genui` 的 `test` 改为仓库根 Vitest 配置入口 | `pnpm --filter @zeus-web/genui test` 直接通过，不再因 `@zeus-js/zeus` alias 失败 |

## 自动化结果

- UI GenUI 包：3 个测试文件、17 项通过。
- UI 根 `pnpm run check`、`check:zeus-workspace`、`check:zeus-imports`、
  `check:exports`、`check:build-output` 通过。
- UI 示例构建：`@zeus-web/example-ai-showcase` `vite build` 成功。
- 浏览器矩阵：Chromium / Firefox / WebKit 共 15/15 通过，
  命令 `pnpm exec vitest --project ai-browser-e2e --run e2e/ai-browser/genui-resource.spec.ts`。
- Terminal 定向测试：10 个文件、74 项通过；其中 Inspector/GenUI 8 个文件、51 项，
  新增 `inspector-exec-owner` 覆盖精确取消、无 id transport 回退和取消后二阶段拒绝；
  `replay.test.ts` 以 `genui-inspector-replay.json` 同一组事件驱动 owner、投影和控制器，
  验证 50%→63%、节点身份、重复刷新合并、失败保留 63%、切到 B 后 A 迟到结果不发布、dispose 后写入被拒绝。
- Terminal `tsc`、frontend build、GUI 构建通过。

## 真实 macOS

- 平台：macOS 24.6.0 arm64，WKWebView 605.1.15，Node `v22.23.3`。
- 命令：`node scripts/run-gui-e2e.mjs --spec specs/e2e-04-dock-occupants.e2e.mjs`。
- 结果：6/6 case 通过；spec verdict `PARTIAL`，原因仍是两条既有声明缺口：
  无模型端点、snippet 由 e2e-05 覆盖；`failures: []`。
- 真实 sshd 读数：状态 `Collected`，采集时间 `2026/12/5 16:39:05`，
  1 分钟负载 `5.1`，磁盘 `/` 使用 `5%`，`[data-zw-genui-surface]` 已挂载，
  `diagnostics: []`。
- 关闭卡片后终端 canvas 与 `.xterm` 仍在，SSH tab 保持连接。
- 截图：`e2e/gui/artifacts/e2e-04/screens/e2e-04-1796459945425.png`。

## 未证明

- Windows WebView2、Linux WebKitGTK：本机无对应桌面宿主，也未触发远端 CI；
  这是环境阻断，不是通过。
- 真实 LLM → 工具调用 → SSH → GenUI 闭环：没有授权的模型端点与脱敏 trace。
- 真实桌面上的双主机切换、同 tab 重连和并发刷新取消：已由 owner/session
  generation 的单元测试覆盖，但本轮 macOS GUI 运行只有一个 sshd；
  不把组件测试外推为原生多主机验收。

## 备注

本轮的 macOS 证据来自干净的 `4490940a`，候选内 GenUI 包固定为
`d5c0b89`。`58fc7db` 之前的 `1f9298b` 证据保留在上一份验收记录中；
两者不能混用。
