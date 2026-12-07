# Live GenUI 资源诊断实现记录

日期：2026-12-07  
范围：Terminal AI Dock 的 model-selected `inspect_server_resource` 资源诊断

## 候选

| 项 | 值 |
| --- | --- |
| Core | `0.2.0-rc.11` / `2cbe17357361d03a253b8a47f861b07bbcede070` |
| UI | `0.2.0-rc.12` / `75404a070dd8bf1f1396b43667d7441562ce6d87` |
| Terminal | `codex/live-genui-resource` |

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
