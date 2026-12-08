# Live GenUI 资源诊断实现记录

日期：2026-12-07
范围：Terminal AI Dock 的 model-selected `inspect_server_resource` 资源诊断

## 候选

| 项 | 值 |
| --- | --- |
| Core | `0.2.0-rc.11` / `2cbe17357361d03a253b8a47f861b07bbcede070` |
| UI | `0.2.0-rc.12` / `75404a070dd8bf1f1396b43667d7441562ce6d87` |
| Terminal | `main` / `589e1654f3f6f749e0daa603e0f6bffaa6beae29` |
| 审查修复 | PR #227 / #228；合并提交 `3e9c18e6` / `589e1654` |

## 实现

- Rust `ai::tool_call` / `streamed_tool_call` 统一校验：只允许一个
  `inspect_server_resource`，id 非空，参数必须是 `{}`；未知工具、非空参数、
  非法 JSON、重复调用都返回 `BadResponse`。
- 现有 `AiRuntimeDeps.runResourceTool` 注入真实 `runInspectorProbe`；host/session
  在工具执行时从活动 tab 读取，模型不能提供。
- `live-resource` 维护 host/tab/session/generation/revision/surface 身份；
  `publishLiveResource` 在提交点重新校验 owner 和 surface，迟到结果只记录
  `result.dropped`，不触碰 DOM。
- `LiveResourcePanel` 复用现有 `mountResourceCard`/GenUI controller；模型工具成功后
  把真实 snapshot 提交到同一个资源卡 surface。模型第二阶段仍只收到 bounded text，
  数值不会被模型文本覆盖。
- `LiveResourcePanel` 只在 AI Dock 的可用模型路径挂载；资源卡关闭/切换/Dock 关闭
  会 dispose surface 和 probe。重复 refresh 由既有 `createInspectorOwner` 单飞。
- 新增资源诊断 prompt editor：用户可以输入自然语言，不再要求先选中文本。
- API key 仍在 Rust vault 边界；WebView 没有读取 key 的 IPC。

## deterministic

- `pnpm typecheck`：通过
- 定向 AI/GenUI/Inspector/layout：49 files / 403 tests
- 全量前端：403 files / 3521 tests
- `pnpm lint`、`pnpm check:source-size`、`bundle budget`：通过
- Rust：`cargo test --features ai ai::`：60 passed, 5 ignored

## live model

使用 magpie `new-api` / `deepseek-v4.1-flash`，key 从受保护配置注入环境变量，
未写入日志或仓库：

```text
cargo test --features ai ai::real_model_tests -- --ignored --nocapture
5 passed
```

覆盖：真实 provider 选择 `inspect_server_resource`、非流式/流式工具结果、
第二阶段解释、取消、endpoint 拒绝和零参数 schema。输出包含
`LIVE_MODEL_PASS`。

## native GUI / live SSH

macOS 本地在 `gui-e2e + ai` 临时验证构建中运行扩展 `e2e-12`：

- 2/2 cases PASS
- live surface 显示真实 `E2E Second` 的 `Collected`、磁盘 5%、观察时间
- correlation `gui-live-1`
- snapshot digest `4f0601…`
- trace：`tool.bound_owner` → `ssh.probe.start` → `ssh.probe.result` →
  `surface.commit`
- 点击 Refresh 后 `observedAt` 更新，DOM 仍为同一 surface
- 关闭 AI Dock 后 `card=false`、`canvas=true`、`remoteTabs=2`

这次 native 验证使用临时 harness（AI feature + 隔离 profile + 直接 host tool
probe），不是真实模型请求；测试 harness 改动未提交到产品分支。

## 未证明 / 阻断

- **L03 同一 correlation 下的完整 native live-model 链路为 `NOT_RUN`**：
  GUI 隔离 profile 没有可用的 vault key；本地 loopback 代理 harness 在 Node
  fetch 路径上未稳定完成，未把它当作产品 PASS。
- Windows WebView2 / Linux WebKitGTK 的新 live-model 链路未运行；RC12 手工资源卡
  的三平台证据仍见 `genui-rc12-resource-card-2026-12-07.md`。
- 真实模型 native 验证需要把 provider key 写入隔离 profile 的 Rust vault，或提供
  受保护的 live harness；在此之前该项保持 `NOT_RUN`，不用 replay 代替。

## 安全边界

- 模型只能选择固定零参数工具；不能提供 host、session、command、URL、timeout。
- 工具只调用固定 Inspector probe；不执行任意 shell、文件写入或 Docker 操作。
- 模型输出不直接进入 `applyMessage`；surface 仍由宿主模板和 GenUI schema 生成。
- key、endpoint 和完整 prompt 不进入 trace/evidence。

## 2026-12-08 审查修复

- 第二阶段强制 `tools: false`，只有 `inspect-server-resource` 的首轮可以选工具；
  第二阶段出现 Tool Call 直接 `BadResponse`。
- `AiRunner` 的取消/会话切换/重置会 abort 当前 run；Resource Tool 用
  `tauriInspectorExec.cancel('tool:<requestId>')` 终止 Probe，取消后不再启动
  第二次模型请求。
- 手动 Refresh 走统一的 `action.refresh` trace，并推进 live surface revision；
  `publishLiveResource` 拒绝旧 revision。
- `LiveResourcePanel` 在 surface 创建失败时也会显示错误，不再被 `hidden` 遮住。
- Tool result 按 UTF-8 字节截断到 4 KiB；Rust 侧再次校验长度和 action。
- Tool Call 的 `arguments` 字段缺失现在拒绝；正常空对象 `{}` 仍接受。
- 修复后验证：定向 408 tests、全量 403 files / 3526 tests、Rust AI 61 passed；
  `typecheck`、`lint`、`source-size`、`build:budget`、`cargo fmt --check` 通过。

## 2026-12-08 A2/A3 后续修复

- 首轮重复 Tool Call 现在先完整读完首轮响应再决定是否执行 Probe；第二个调用直接
  `BadResponse`，不执行 Probe、不启动第二阶段。
- Host Tool 失败按 `cancelled` / `timeout` / `disconnected` / `stale-owner` /
  `surface-unavailable` / `probe-failed` 映射到对应 `AiFailureKind`，不再统一
  丢弃为 `bad-response`。
- Rust 在非流式、流式 `[DONE]` 和流结束三个位置统一拒绝 `tools=false` 时的
  Tool Call；第二阶段即使带文本和 Tool Call 也必须失败。
- 同 tab 后端 session 重连会递增 generation，旧 generation 的结果不能提交到新
  Surface。
- `LiveResourcePanel` 挂载失败可见并可 Retry；Dock 关闭到 Probe 取消有独立接线
  测试。
- 验证：定向 7 files / 82 tests；全量 405 files / 3537 tests；Rust AI
  `65 passed, 5 ignored`；`typecheck`、`lint`、`source-size`、`cargo fmt --check`
  通过。
