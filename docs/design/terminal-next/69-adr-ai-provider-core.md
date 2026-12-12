---
status: accepted-for-implementation
updated: 2026-12-11
scope: "Terminal Next AI Provider Core 的架构决策记录"
baseline: "main@f0bdfb04020b60abc29968f900c01c5268c319b1"
implementationOwner: "ds4.1-f"
relatedDesign: "68-ai-provider-core-detailed-design.md"
---

# 69 · AI Provider Core ADR

本文记录 Terminal Next Provider Core 的不可随意改写的架构决策。详细的数据模型、IPC、页面和验收方案见 68 · AI Provider Core 详细设计。现有 AI MVP 的实际入口见 07 · UX4 AI Inspector、61 · 扩展、AI 与 Inspector 以及 src-tauri/src/ai/。

每项决策的状态表示设计已经可以交给实现者。它不表示对应生产代码、真实 Provider、OAuth 或跨平台凭据验收已经完成。

## ADR-001 · 采用 DSH 运行时抽象与 Magpie 供应商管理的组合

**状态**

已接受。

**上下文**

Terminal 已有 Tauri、Rust AI transport、ai_model_profiles、CredentialRef、Vault 和 endpoint policy。DSH 提供适合运行时的 Provider Registry、Model Adapter、Model Profile、能力声明和流式取消抽象。Magpie 提供适合供应商管理的 preset、provider instance、模型目录、能力管理、连接测试和认证体验。完整引入任一外部运行时都会扩大依赖、网络面和生命周期边界。

**决策**

运行时采用 DSH 风格的最小抽象。设置和目录采用 Magpie 风格的 ProviderPreset、ProviderInstance、ModelCatalog、认证方式和 Test Connection。Terminal 自己保留 Tauri IPC、SQLite、Credential Provider、请求取消和审计边界。

**影响**

Provider、协议和模型能力可独立演进。已有 src-tauri/src/ai/transport.rs、profile.rs、endpoint.rs、prompt.rs 可复用。实现者需要把现有 profile 读取和 transport 收敛到新抽象，不能复制另一套 HTTP client 或引入完整 Gateway。

**替代方案**

完整嵌入 DSH Runtime、完整嵌入 Magpie Gateway、通过 Node sidecar 代理，都会引入与本地 Terminal 不匹配的进程、网络和权限边界，因此不采用。

**实现约束**

Provider Registry 必须是 Rust 侧唯一的协议注册入口。前端只消费公开 DTO。每个 adapter 必须通过相同的 request、stream、cancel 和 public error 契约。

**验证方式**

Rust Registry 和 adapter 单测、受控 HTTP 测试、scripts/check-ai-isolation.mjs、前端 typecheck、feature-off 编译和真实 Provider 分级证据。

## ADR-002 · P0 自建最小 ModelDriver，不立即引入 Rig

**状态**

已接受。

**上下文**

当前项目已有稳定的 Tauri command、Rust reqwest transport、SSE parser、CancelFlag 和 Context Review。P0 需求是供应商接入、模型能力和安全认证边界，不是 Agent 编排、工具调用或多步推理。

**决策**

P0 自建 ProtocolAdapter 和 ModelDriver 最小接口。P0 只覆盖请求构造、响应解析、stream、cancel、错误分类和能力校验。暂不引入 Rig 或其他 Agent runtime。

**影响**

实现范围保持可审查，现有 reqwest 和 Tauri 生命周期可以继续使用。未来需要工具调用、结构化输出、工作流编排时，必须另做 ADR，不能把 Agent runtime 隐式塞入 Provider Core。

**替代方案**

现在引入 Rig 可以减少部分请求封装代码，但会扩大依赖和安全审计面，也无法替代 Terminal 自有的 CredentialRef、Context Review 和 IPC 约束。

**实现约束**

ModelDriver 不得获得 Shell、PTY、SSH Secret、任意 Tauri command 或文件系统能力。它只接收已经通过能力和审批校验的公开请求与 Rust 内部的零化 secret。

**验证方式**

接口契约测试、取消和迟到事件测试、无 tool capability 的编译审计、feature-off isolation 测试。

## ADR-003 · ProviderPreset、ProviderInstance、ModelCatalog、ModelProfile 分层

**状态**

已接受。

**上下文**

把 provider 名称、endpoint、账号、模型能力和用户默认参数放在一行旧 profile 中，会让多账号、模型目录、共享配置和认证迁移互相耦合。现有 ai_model_profiles 仍需要兼容读取。

**决策**

采用四层实体。

- ProviderPreset 是应用内置的供应商模板，描述默认协议、认证方式和公开能力。
- ProviderInstance 是用户的一组连接配置，拥有 endpoint、显示名、CredentialRef 和连接状态。
- ModelDefinition 是目录中的模型和能力项，可来自 preset、instance discovery 或用户覆盖。
- ModelProfile 是 Terminal 实际调用的推理配置，引用 instance 和 model，保存 temperature、token limit、timeout、streaming 和 reasoning effort 等参数。

**影响**

同一 provider 可以有多个 instance。模型能力不会被 profile 的任意字段伪造。删除 instance 时必须显式处理引用它的 profile。

**替代方案**

继续扩展 ai_model_profiles 单表会保留旧耦合，拒绝。让前端自行拼接 provider 和 model metadata 会绕过 Rust 侧校验，拒绝。

**实现约束**

Profile 不重复保存 instance 的 endpoint 和认证信息。跨表读取必须在同一个数据库事务或一致性快照中完成。公开 DTO 不得包含 secret。

**验证方式**

schema migration 读回、旧 profile 兼容测试、删除引用阻断测试、跨 IPC DTO snapshot 测试。

## ADR-004 · Rust 持有 secret，CredentialRef 是唯一认证边界

**状态**

已接受。

**上下文**

现有项目已经通过 CredentialRef、Vault 和系统 Provider 管理主机、密钥和模型凭据。把 API key 放到 renderer、SQLite、普通日志或 profile 导出会扩大泄露面，也会破坏现有审计边界。

**决策**

SQLite 只保存 CredentialRef。Rust CredentialResolver 在请求即将发送时读取 secret，使用 Zeroizing 内存对象构造 Authorization，发送后尽快释放。renderer 只能看到 hasCredential、provider 类型、账号公开信息和状态。

**影响**

设置页面需要通过 save/update credential command 完成写入。模型 profile、Team Sync、导入导出和错误对象都不能携带明文 secret。旧的 password kind 必须继续兼容读取，规范化 apiKey kind 的替换时机另行决定。

**替代方案**

前端直接读取 Vault、在 SQLite 保存 API key、把 key 放入环境变量后通过普通 IPC 传递，都违反现有边界，拒绝。

**实现约束**

禁止新增 read-secret IPC。日志、事件、错误和 evidence 必须有 secret scan。端点 query 中的 key、token、signature 等字段拒绝。Team Sync 只传公开配置和重新绑定占位信息。

**验证方式**

Rust CredentialResolver 单测、IPC 序列化检查、日志和 artifact secret scan、feature-off 检查、Vault KAT 和系统 Provider 的平台证据。

## ADR-005 · P0 只支持 OpenAI-compatible Chat Completions

**状态**

已接受。

**上下文**

现有 transport 已经实现 OpenAI-compatible Chat Completions 的请求、SSE、取消和 endpoint policy。Anthropic Messages、OpenAI Responses 和各供应商的特殊字段会引入不同的消息、工具、usage 和错误语义。

**决策**

P0 只实现 openai-chat-completions。ProviderPreset 通过同一协议适配常见兼容服务和本地 loopback 服务。Anthropic Messages 与 OpenAI Responses 进入 P1，必须新增独立 adapter、能力矩阵和证据，不在 P0 用 provider 名称分支模拟。

**影响**

P0 的能力集合以 chat、streaming、temperature、maxOutputTokens 和可选 reasoningEffort 为主。只支持 Responses 或 Anthropic 的供应商暂不能标记为 P0 可用。

**替代方案**

为每个供应商复制一套请求代码，会产生行为漂移。用一个“万能 JSON” adapter 会丢失类型化能力和错误分类，均拒绝。

**实现约束**

ProtocolAdapter 必须声明 ApiProtocol 和 ModelCapabilities。生成前校验 profile 参数与能力的交集。响应 body 超限、错误 body 和未知字段按统一安全策略处理。

**验证方式**

fake HTTP 覆盖 request body、headers、SSE、非 2xx、坏 JSON、超时和 cancel。真实 Provider 只作为单独的外部证据。

## ADR-006 · AI transport 使用独立 feature，feature-off 不保留模型网络入口

**状态**

已接受。

**上下文**

项目已有非默认 ai Cargo feature 和 isolation 检查。Provider Core 会增加 adapter、目录和能力代码，若 feature-off 仍编译 transport 或注册 command，会让默认构建保留不必要的网络入口。

**决策**

模型网络 transport、provider adapter、AI Tauri commands 和相关依赖继续置于非默认 ai feature。公开的无网络数据结构可以保留在不含 transport 的模块中，但不能注册可发起模型请求的 command。

**影响**

默认构建仍可运行 Terminal Core。AI-enabled 构建独立验证。前端必须处理 feature-disabled 状态，而不是假定 command 一定存在。

**替代方案**

所有构建都包含 AI 但在运行时关闭，会扩大默认攻击面和构建体积，拒绝。把请求搬到 renderer 会违反 ADR-004，拒绝。

**实现约束**

更新 scripts/check-ai-isolation.mjs 和 Cargo feature graph。feature-off binary、bundle 和 command registry 都要检查。AI 相关 schema migration 不得在 feature-off 时破坏旧数据库读写。

**验证方式**

feature-on Rust tests、feature-off build、symbol scan、dependency graph scan、前端 disabled-state 测试。

## ADR-007 · 旧 ai_model_profiles 采用 additive migration，CredentialRef 原样保留

**状态**

已接受。

**上下文**

已有用户数据来自 ai_model_profiles，其 endpoint、provider、model_id 和 secret_ref 可能已经被本机 Vault 或系统 Provider 使用。迁移时读取并重写 secret 会造成不可逆风险。

**决策**

通过项目已有增量 migration 创建新表。为每个旧 profile 创建稳定的 ProviderInstance，将 provider 和 endpoint 迁移到 instance，将模型字段迁移到 catalog/profile。secret_ref 原样迁移，不读取、不重写。旧行和预迁移备份保留到字段级读回完成。

迁移过程必须具备 checkpoint、journal、冲突结果和恢复路径。失败时保留旧表可读，标记 migration-required，不能把旧引用压成无凭据。

**影响**

迁移可能产生一个 instance 对应一个旧 profile，这是 P0 的兼容优先策略。后续用户可以合并 instance，但不能在迁移阶段猜测账号相同。

**替代方案**

一次性 destructive rename、先读取 secret 再写入新 provider、强制用户重新输入 key，都会破坏数据连续性，拒绝。

**实现约束**

复用现有迁移恢复和备份机制。迁移验证必须覆盖空值、损坏 CredentialRef、未知 provider、重复 endpoint、WAL/SHM、重复 operationId 和中途进程终止。

**验证方式**

旧库 harness、字段级 SHA/读回、restore/retry、corrupt/read-only/restart 以及真实 SQLite transaction tests。

## ADR-008 · 能力声明采用 preset、catalog、user 三层合并

**状态**

已接受。

**上下文**

供应商模板可以提供默认能力，目录可以描述具体 model，用户可能需要覆盖自托管模型或供应商返回的错误目录。单一来源会在静态目录、自动发现和真实可用性之间产生混淆。

**决策**

能力按以下优先级合并。

1. preset 提供协议默认值和安全上限。
2. model catalog 提供具体模型的已知能力和上下文限制。
3. user override 只能收窄能力或补充明确的兼容声明，不能绕过 preset 的安全上限。

最终能力用于 UI、请求前校验和 evidence。Model Catalog 不等于 provider 在线或账号有权调用该模型。

**影响**

UI 必须把“目录已知”“连接测试通过”“本次请求可用”分开显示。未知能力按保守规则处理，不能自动启用工具、文件、图像或 reasoning 参数。

**替代方案**

完全相信供应商 models 接口、完全相信用户输入、或把所有 model 当成全能力，均会把目录信息误当成安全权限，拒绝。

**实现约束**

能力枚举必须是可序列化、可版本化的公开 DTO。每次 capability override 记录来源和修改时间。reasoning effort 等字段只有 adapter 明确声明支持时才发送。

**验证方式**

能力合并表格测试、未知能力拒绝测试、profile 参数校验和前端状态测试。

## ADR-009 · OAuth 通过 Provider Plugin 后续接入

**状态**

已接受。

**上下文**

OAuth 涉及浏览器回调、设备码、refresh token、账号撤销、系统浏览器和平台安全存储。API key 的写入、轮换和错误处理不能代表 OAuth 生命周期。

**决策**

P0 只实现 None 和 API Key。OAuth 作为 Provider Plugin 能力在 P2 接入。Plugin 只能请求受限的 credential operation、browser callback 和公开 account status，不能直接读取 vault、Shell、PTY 或任意 Tauri command。

**影响**

P0 页面可以显示 OAuth 未启用或待配置。实现 OAuth 前必须单独确定 callback 方案、CSRF/state、token rotation、注销和跨平台系统存储。

**替代方案**

在 P0 中把 OAuth token 当作 API key 存储，或由 renderer 直接持有 refresh token，都会丢失生命周期与平台安全边界，拒绝。

**实现约束**

refresh token 仍只进 Credential Provider。access token 不进入 SQLite、普通日志、Team Sync 或前端持久化 state。Plugin manifest、权限和 callback origin 需要签名或可信来源策略。

**验证方式**

单独的 OAuth ADR、平台安全评审、mock identity provider、过期刷新和撤销测试、真实 macOS/Windows/Linux credential evidence。

## ADR-010 · 不自动重试已发送请求，取消和迟到事件按 requestId 隔离

**状态**

已接受。

**上下文**

模型请求可能在服务端已经执行后才发生客户端超时或连接断开。自动重试会造成重复生成、重复计费和副作用不透明。多标签页和快速取消还会产生迟到 stream event。

**决策**

系统不自动重发已经发送的请求。401、403、429、timeout、网络失败和坏响应由用户主动 Retry。每次 Retry 生成新的 requestId 和 runId，取消只针对一个 requestId。前端只接受当前 run 的事件，迟到事件直接丢弃。

**影响**

用户会看到明确的失败分类和可操作的 Retry。重复请求风险由用户显式承担。429 的 retryAfter 可展示，但不自动发送。

**替代方案**

透明自动重试可能改善短暂网络失败，但无法知道服务端是否已执行，因此不采用。按 provider 全局重试会串扰多个 profile，也不采用。

**实现约束**

Rust StreamSupervisor 必须维护 requestId 状态、一次性 terminal event 和 drop cleanup。前端 store 不能用 profileId 单独识别活动 run。

**验证方式**

网络断开、迟到 chunk、重复 cancel、快速 Retry、429 retry-after 和多 profile 并发测试。

## ADR-011 · Model Catalog 不等于真实可用性，连接测试单独记录

**状态**

已接受。

**上下文**

静态目录或 models 接口只能说明模型名称存在。账号权限、区域、计费、配额、endpoint 路由和模型暂时故障都可能让真实请求失败。

**决策**

Provider 状态拆成 configured、catalog-known、connection-tested、request-succeeded 和 needs-credential 等事实。Test Connection 是用户主动触发的最小请求或模型列表请求，结果记录时间、provider instance、model、requestId、分类和安全摘要。

**影响**

UI 不显示“目录存在”作为“可以生成”。测试结果过期后回到 unknown 或 stale。真实 Provider 证据不得用 fake HTTP 测试替代。

**替代方案**

保存一次成功状态后长期显示可用会产生误导，拒绝。每次打开页面自动请求会泄露使用时机和增加费用，拒绝。

**实现约束**

测试请求不能记录 prompt、completion、Authorization 或原始错误 body。成本和配额敏感的 provider 默认采用 metadata probe，生成 probe 需要用户确认。

**验证方式**

静态目录、fake HTTP、过期状态、401/403/429 和真实 Provider 分层报告。

## ADR-012 · 当前不实现对外 HTTP Gateway

**状态**

已接受。

**上下文**

Terminal 是本地桌面应用，当前需求是为本地 UI 和 Inspector 提供模型调用。对外 Gateway 会引入监听地址、访问令牌、租户隔离、审计、速率限制、CORS、进程生命周期和远程攻击面。

**决策**

P0/P1 不提供对外 HTTP Gateway。AI 请求只能由 Terminal Rust runtime 在用户明确操作和 Context Review 通过后发起。若未来需要本地 loopback API，必须限制为显式启用、随机 bearer、绑定 loopback、来源校验、单用户生命周期和独立安全评审。

**影响**

外部客户端不能直接复用 Terminal Provider 配置。当前实现可以复用已有 adapter，但不会暴露新的监听端口。

**替代方案**

内置 Gateway 看似可以统一 provider，但会把桌面应用变成服务端，超出本期范围，拒绝。

**实现约束**

不得新增任意 bind/listen command。Provider adapter 只使用已有出站网络路径。loopback model endpoint 与 Terminal 对外 API 是两个独立概念。

**验证方式**

端口监听扫描、Tauri command registry 检查、feature-off isolation、权限审计和 release smoke。

## 变更规则

以下变更必须新增或修订 ADR，并更新 68 号详细设计。

- 引入第二套 HTTP client、Agent runtime 或 Node sidecar。
- 支持 Anthropic Messages、OpenAI Responses、工具调用或结构化输出。
- 让 secret 离开 Rust CredentialResolver。
- 改变旧 ai_model_profiles 的迁移与回滚语义。
- 开放 OAuth、多账号路由或对外 HTTP Gateway。
- 把 Model Catalog 或本机 Test Connection 结果用作正式 Provider 可用性或 release qualification。

