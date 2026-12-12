---
status: canonical-index
updated: 2026-12-11
fact_baseline: "main@f0bdfb04020b60abc29968f900c01c5268c319b1"
scope: "Terminal Next product, architecture, UX, security, acceptance and document governance entry"
---

# Terminal Next 统一设计规格

本目录是 Terminal Next 的唯一设计入口。产品与交互目标保存在 00～12。2026-12-03 的实施交接基于 `main@f0bdfb04`，覆盖 Core、系统凭据、内置扩展、可选智能与发布。11 月规格中的“当前实现”均对应其文档头的历史 SHA。

**实现者从 [64 · Phase VII 详细落地设计](64-phase-vii-detailed-design.md) 开始，先阅读 [65 · 上批次实现审查](65-previous-batch-implementation-review.md)、[66 · Phase VII 实施进度](66-phase-vii-implementation-progress.md) 和 [67 · 实现 1 对应实现审查](67-implementation-1-review.md)，再回到 [62 · 实施任务与交付验收](62-delivery-plan.md) 领取切片。** 58～61 给出与生产入口相接的交互、数据和失败处理。候选资格见 [57 · Phase VI](57-phase-vi-release-delivery.md)；旧设计在 [archive](archive/legacy-drafts/)。

Provider Core 的实现状态见 [68 · AI Provider Core 详细设计](68-ai-provider-core-detailed-design.md) 与 [69 · AI Provider Core ADR](69-adr-ai-provider-core.md)。P0 已落地 ProviderPreset/Instance/Catalog/Profile v2、additive backfill、Test Connection 与设置页；P1/P2 仍未实现。

## 先读什么

| 角色 | 阅读顺序 |
| --- | --- |
| 任何实现者 | [64 · Phase VII 详细落地设计](64-phase-vii-detailed-design.md) → [65 · 上批次实现审查](65-previous-batch-implementation-review.md) → [66 · Phase VII 实施进度](66-phase-vii-implementation-progress.md) → [67 · 实现 1 对应实现审查](67-implementation-1-review.md) → [资源契约](02-architecture-and-invariants.md) → [任务与验收](62-delivery-plan.md) |
| UI/交互 | [`03-ui-ux-blueprint.md`](03-ui-ux-blueprint.md) → [`04-ux1-terminal-workspace.md`](04-ux1-terminal-workspace.md) |
| 凭据/安全 | [`05-ux2-credentials.md`](05-ux2-credentials.md) → [`08-data-security-migration.md`](08-data-security-migration.md) |
| 插件/AI | [`06-ux3-extension-platform.md`](06-ux3-extension-platform.md) → [`07-ux4-ai-inspector.md`](07-ux4-ai-inspector.md) |
| 测试/发布 | [`09-test-acceptance-release.md`](09-test-acceptance-release.md) → [`11-document-governance.md`](11-document-governance.md) |
| 产品负责人 | [`00-product-blueprint.md`](00-product-blueprint.md) → [`12-final-review-and-open-decisions.md`](12-final-review-and-open-decisions.md) |

## 文档地图

| 文件 | 内容 |
| --- | --- |
| `00-product-blueprint.md` | 定位、用户、范围、里程碑、版本边界、成功判据 |
| `01-current-state-and-gap.md` | 2026-11-16 基线的代码事实、证据等级、已有/部分/未验证/仅设计能力 |
| `02-architecture-and-invariants.md` | Shell、Session、SFTP、Credential、Extension、AI、Inspector 的统一架构与不变量 |
| `03-ui-ux-blueprint.md` | 信息架构、页面地图、设计 Token、状态、键盘、IME、平台和参考图约束 |
| `04-ux1-terminal-workspace.md` | Terminal Workspace 的现状复审、交互、布局算法、生命周期契约和剩余验收 |
| `05-ux2-credentials.md` | 凭据交互状态机、Provider 抽象、系统存储门禁和安全验收 |
| `06-ux3-extension-platform.md` | 可信内置扩展 v0、SDK、Registry、Capability Gateway 和隔离边界 |
| `07-ux4-ai-inspector.md` | AI MVP、ModelDriver、Context Review、审批和 Server Inspector |
| `08-data-security-migration.md` | 数据模型、IPC、迁移、回滚、产品 Identifier 与跨版本兼容 |
| `09-test-acceptance-release.md` | Level 1～4 验收、证据冻结、性能、发布阻断和跨平台矩阵 |
| `10-pr-implementation-plan.md` | 已合并能力、补齐任务、新能力和可独立 Draft PR 顺序 |
| `11-document-governance.md` | 旧文档映射、保留/归档/删除、引用迁移和文档门禁 |
| `12-final-review-and-open-decisions.md` | 独立架构复审、已解决冲突、风险与需要产品负责人确认的事项 |
| [58 · 实施交接](58-implementation-handoff.md) | 已有能力、蓝图场景、十项决策及资源所有权 |
| [59 · 工作台与日志](59-workbench-and-logs.md) | 十个页面、跨平台交互、四个日志来源、分页和导出 |
| [60 · 凭据与迁移](60-credentials-and-migration.md) | 试连、系统 Provider、原子切换、导入与恢复 |
| [61 · 扩展、AI 与 Inspector](61-extensions-ai-inspector.md) | 可信扩展、可编辑审批、模型传输及按需探测 |
| [62 · 实施任务与验收](62-delivery-plan.md) | ds4.1-f 的切片、依赖、验证和六项交付门禁 |
| [63 · 实施进度](63-implementation-progress-2026-12-03.md) | 本轮已完成的切片、自动化结果与未运行边界 |
| [64 · Phase VII 详细落地设计](64-phase-vii-detailed-design.md) | 候选集成、跨平台资格、凭据/Inspector、性能、证据和 D3 的实现设计 |
| [65 · 上批次实现审查](65-previous-batch-implementation-review.md) | 上批次生产入口、构建契约、迁移结果和 evidence provenance 的问题清单 |
| [66 · Phase VII 实施进度](66-phase-vii-implementation-progress.md) | P1/P2 修复结果、同指纹 D1/W4/GUI/D2 证据、门禁与未运行边界 |
| [67 · 实现 1 对应实现审查](67-implementation-1-review.md) | 命令层幂等、workflow 当前 step 环境、GUI 候选身份一致性和 PARTIAL/BLOCKED 失败闭环 |

## Provider Core 文档

| 文件 | 内容 |
| --- | --- |
| [68 · AI Provider Core 详细设计](68-ai-provider-core-detailed-design.md) | Provider 分层、模型能力、认证、迁移、Runtime、UI、测试和 P0/P1/P2 交付门禁 |
| [69 · AI Provider Core ADR](69-adr-ai-provider-core.md) | DSH/Magpie 组合、最小 ModelDriver、CredentialRef、协议范围、feature isolation、迁移、OAuth、重试和 Gateway 决策 |

## 事实等级

设计中使用以下严格状态，不允许把较弱状态写成完成：

- `IMPLEMENTED`：当前 HEAD 中有生产实现，并有与该断言对应的自动化或代码证据。
- `PARTIAL`：实现存在，但有明确链路、平台或行为缺口。
- `UNVERIFIED`：代码或测试存在，当前没有足够的真实环境证据。
- `DESIGN_ONLY`：只有本目录或历史设计，没有生产实现。
- `BLOCKED`：有明确外部前置条件，例如签名身份、设备、权限或平台环境。
- `OBSOLETE`：旧设计被当前规格取代，不得作为编码依据。

`PASS` 只表示指定 SHA、指定环境和指定证据均通过；`NOT_RUN`、`PARTIAL`、`BLOCKED` 不属于 PASS 的同义词。

## 2026-11-16 设计输入与参考图

本轮已经完整读取用户提供的 v2.0 合订版：

用户提供的 v2.0 合订版（2275 行；外部原件，不作为仓库内编码依赖）

v2.0 的文档头部声称基线为 `1a24eed`，并声称 10 张桌面图与 4 张 Windows 图已经位于 `assets/reference/`。本轮重新核对后，以当前仓库 HEAD 为准：

- 当时的 `main` 是 `5f248631e6fff10e824de34cd73b2291fc8ab416`，不能继续使用 v2.0 旧 SHA 作为现状。
- 找到并纳入本目录的 10 张 1586×992 桌面参考图：[`assets/reference/desktop/`](assets/reference/desktop/)。
- 当前执行环境没有找到 v2.0 声称的 4 张 Windows 参考图；本规格把它们标记为缺失，不用其他图片代替。
- 参考图是视觉输入，不是产品截图，不是功能或数据证据。对应关系见 [`03-ui-ux-blueprint.md`](03-ui-ux-blueprint.md) 和 [`12-final-review-and-open-decisions.md`](12-final-review-and-open-decisions.md)。

## 不能绕过的仓库规则

- 保留 Tauri 2 + Rust + React 19 + TypeScript + Vite + Zustand + shadcn/ui + xterm.js；设计阶段不重写稳定的 PTY、SSH、OUTPUT ACK、数据库恢复和 SFTP 传输底层。
- Terminal Canvas 的可见性不拥有 Session 生命周期。路由、面板、主题、窗口尺寸和 Dock 变化不能重建 PTY/SSH。
- SFTP Transfer Queue、Lease 和 Registry 由服务层拥有，Dock 只显示它们。
- 任何秘密只通过 Provider 解析；SQLite、localStorage、普通日志、AI 上下文和扩展 API 不保存明文。
- 可信内置扩展不等于第三方沙箱。主 WebView 中的动态 JavaScript 不得被称为隔离插件。
- AI 默认只生成解释、摘要和命令草稿；模型输出不能直接写入 Shell，也不能拥有 SSH Secret、raw PTY handle 或 Session owner 权限。
- 指纹路径有改动时，按 [`docs/release/workflow-rules.md`](../../release/workflow-rules.md) 重新冻结和采集证据，不手工修改旧 manifest。

## 设计与实施交接

本次交付提供详细规格与后续实现任务。2026-11-16 的原始 PR 拆分保存在 [10](10-pr-implementation-plan.md)；实现者按 [62](62-delivery-plan.md) 上列的依赖和验证交付。更改品牌、默认存储、正式签名或分发渠道前，按 [58 的决策表](58-implementation-handoff.md) 核对适用的发布与迁移条件。
