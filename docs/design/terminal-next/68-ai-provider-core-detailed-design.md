---
status: implementation-design
updated: 2026-12-11
scope: "Terminal Next Provider Core、模型目录、认证和 AI Runtime 的详细设计"
baseline: "main@f0bdfb04020b60abc29968f900c01c5268c319b1"
implementationOwner: "ds4.1-f"
relatedAdr: "69-adr-ai-provider-core.md"
---

# 68 · AI Provider Core 详细设计

## 1. 设计结论

Terminal 采用 DSH 的运行时抽象作为主线，采用 Magpie 的供应商管理方式补足 Provider preset、模型目录、能力声明、认证方式和连接测试。

本设计不把 Magpie Gateway、DSH Runtime、第三方 Agent 框架或外部 HTTP Gateway 直接嵌入 Terminal。Terminal 保留本地 Tauri 应用的边界，模型请求由 Rust 发起，密钥由现有 Credential Provider 解析，前端只持有公开配置和一次性的用户批准上下文。

目标结构如下。

```text
Terminal UI
  ├─ Provider Settings
  ├─ Model Catalog
  ├─ Model Profile
  └─ Context Review / Approval
          │ typed IPC
          ▼
Terminal AI Runtime
  ├─ ProviderRegistry
  ├─ ProviderPresetRegistry
  ├─ ModelCatalogStore
  ├─ CredentialResolver
  ├─ CapabilityPolicy
  ├─ ProtocolAdapter
  ├─ StreamSupervisor
  └─ RequestAudit
          │
          ├─ Credential Provider / Vault
          └─ HTTPS or explicit loopback HTTP
```

第一期的唯一网络适配器是 OpenAI-compatible Chat Completions。Provider 数量通过 preset 和配置数据扩展，不能通过复制 HTTP client 扩展。Anthropic Messages、OpenAI Responses、OAuth、自动发现和多账号路由进入后续切片，必须遵守本设计的同一接口和安全边界。

## 2. 假设和边界

### 2.1 当前项目事实

- `src-tauri/src/ai/` 已存在 Rust 侧 AI 模块。
- 当前 Tauri 命令包括 `ai_available`、`ai_profiles_list`、`ai_generate` 和 `ai_cancel`。
- 当前请求从 Rust 侧读取 `ai_model_profiles`，再由 Rust 读取 Vault secret、构造请求和解析 SSE。
- 前端已有 Context Review、审批、run state、model profile 和 endpoint policy。
- `ai_model_profiles` 目前同时承载 Provider、endpoint、model、采样参数和 CredentialRef。
- CredentialRef 的真实秘密在 Vault 或系统 Provider，SQLite 只保存引用。
- `ai` 是非默认 Cargo feature，已有 feature isolation 检查。
- `reqwest` 已是项目现有依赖，不能因为 AI 再引入第二套 HTTP client。

### 2.2 本设计假设

1. Terminal 是本地桌面客户端，Provider 配置主要由单个本地用户管理。
2. Team Sync 可以同步公开 Provider 配置和 profile 元数据，但默认不上传 API key、OAuth refresh token 或系统凭据内容。
3. 真实模型请求必须能在没有 SSH Session 的情况下运行。Explain Selection 等动作可以绑定 Session，但 Provider Runtime 不拥有 Session。
4. 生产构建继续保持 AI 可按 feature 关闭。AI 关闭时 Core、SSH、SFTP、PTY 和数据库恢复不能依赖 AI 模块。
5. 第一阶段允许用户手动填写模型 ID。自动发现属于增强能力，不成为首次配置的硬依赖。
6. 本文的 P0 已按 schema、IPC 和测试契约落地；P1/P2 扩展 Provider 数量前仍须先完成对应 adapter、ADR 和平台证据。

### 2.3 明确不做

- 不在 Terminal 内提供对外 HTTP Gateway。
- 不让模型直接执行 Shell、读写 PTY、读取 SSH secret 或调用任意 Tauri command。
- 不引入常驻 Node sidecar 或完整 DSH Runtime。
- 不把 OAuth、订阅型账号和第三方登录作为 API Key 的隐式变体。
- 不用模型目录的展示数据替代真实连接测试。
- 不以 Mock 连接结果表示真实 Provider 可用。

## 3. 设计目标和成功标准

### 3.1 目标

| 目标 | 设计结果 |
| --- | --- |
| Provider 可扩展 | preset、instance、adapter、catalog 和 profile 分层，新增供应商不复制核心状态机 |
| 密钥不进 renderer | Rust 读取 CredentialRef，Rust 组装 Authorization，IPC 不返回 secret |
| 模型能力可解释 | capability 由 preset、catalog 和用户覆盖按来源合并，并显示来源 |
| 运行时可取消 | requestId 一对一绑定取消令牌，取消后丢弃迟到事件 |
| 配置可迁移 | 旧 `ai_model_profiles` 可映射到新 provider instance 和 profile，不改变已有 CredentialRef |
| 失败可诊断 | 统一错误分类，区分配置、认证、限流、网络、协议和用户取消 |
| Core 不被 AI 影响 | AI feature-off、Provider 不可用和请求故障都不能阻断终端核心路径 |

### 3.2 完成判据

- P0 Provider preset、Provider instance、Model catalog、Model profile 和 CredentialRef 分离完成。
- P0 OpenAI-compatible adapter 继续复用现有 Rust transport，支持流式、取消、超时和连接测试。
- P0 旧 profile 在迁移后可以继续生成，不要求用户重新输入 API key。
- P0 API key 不出现在 SQLite、前端 state、普通 tracing、错误对象、context artifact 和测试报告。
- P0 公开配置可以导入导出和 Team Sync，secret 只通过 CredentialRef 重新绑定。
- P1 能力声明、reasoning effort、model discovery、provider health 和 preset 更新有独立状态。
- P2 OAuth、多个账号、路由策略和外部 gateway 不影响 P0 数据模型。

## 4. 分层模型

### 4.1 ProviderPreset

ProviderPreset 是内置或受信任的供应商模板。它描述供应商的默认协议、endpoint 规则、认证方式、模型目录入口和能力默认值。它不保存用户密钥，也不等于用户的可用账号。

```rust
pub struct ProviderPreset {
    pub id: String,
    pub display_name: String,
    pub publisher: String,
    pub protocol: ApiProtocol,
    pub default_base_url: String,
    pub auth_methods: Vec<AuthMethod>,
    pub catalog_source: CatalogSource,
    pub default_capabilities: CapabilityDefaults,
    pub trust_level: PresetTrustLevel,
}
```

P0 preset 来源为编译时静态 registry。用户自定义 Provider 不执行动态代码，使用 `custom-openai-compatible` preset 和用户填写的 base URL。后续 Provider Plugin 只能通过明确的 plugin capability 和签名校验加入，不允许直接加载任意 JavaScript。

### 4.2 ProviderInstance

ProviderInstance 表示用户的一组供应商连接配置。一个 preset 可以有多个 instance，例如官方账号、公司代理和本地 gateway。

```rust
pub struct ProviderInstance {
    pub id: String,
    pub preset_id: String,
    pub name: String,
    pub base_url: String,
    pub protocol: ApiProtocol,
    pub auth: AuthBinding,
    pub enabled: bool,
    pub allow_plaintext_loopback: bool,
    pub created_at: i64,
    pub updated_at: i64,
}
```

`ProviderInstance` 不保存 API key。`AuthBinding` 只保存认证类型、CredentialRef、profile binding 和认证状态摘要。

### 4.3 ModelDefinition

ModelDefinition 是某个 instance 可以使用的模型描述。模型目录只提供能力和展示信息，不能声明网络连接一定可用。

```rust
pub struct ModelDefinition {
    pub id: String,
    pub provider_instance_id: String,
    pub model_id: String,
    pub display_name: String,
    pub source: ModelSource,
    pub context_window: Option<u32>,
    pub max_output_tokens: Option<u32>,
    pub capabilities: ModelCapabilities,
    pub reasoning_efforts: Vec<ReasoningEffort>,
    pub deprecated_at: Option<i64>,
    pub observed_at: i64,
}
```

### 4.4 ModelProfile

ModelProfile 是 Terminal AI 动作消费的稳定配置。它选择一个 ProviderInstance 和 model ID，并提供请求级默认值。Profile 不复制 Provider 认证信息。

```rust
pub struct ModelProfile {
    pub id: String,
    pub name: String,
    pub provider_instance_id: String,
    pub model_id: String,
    pub reasoning_effort: Option<ReasoningEffort>,
    pub temperature: Option<f32>,
    pub max_output_tokens: u32,
    pub timeout_ms: u32,
    pub streaming: bool,
    pub enabled: bool,
}
```

现有 `ai_model_profiles` 作为兼容读取入口，迁移后 profile 只保存 `provider_instance_id`。不再把 endpoint、provider 和 CredentialRef 复制到每一个 profile。

### 4.5 ProtocolAdapter

ProtocolAdapter 负责协议语义，不负责用户配置、秘密生命周期、UI 状态或 Session 生命周期。

```rust
#[async_trait]
pub trait ProtocolAdapter: Send + Sync {
    fn protocol(&self) -> ApiProtocol;
    fn validate_model(&self, model: &ModelDefinition) -> Result<(), ProviderConfigError>;
    fn build_request(&self, input: AdapterInput) -> Result<HttpRequestSpec, AdapterError>;
    fn decode_response(&self, response: HttpResponse) -> Result<AdapterEvent, AdapterError>;
    fn decode_stream_line(&self, line: &str) -> Result<StreamEvent, AdapterError>;
}
```

P0 `OpenAiChatCompletionsAdapter` 复用当前 `build_messages`、SSE 解析、`[DONE]` 终止和 response size ceiling。后续 adapter 必须复用 Runtime 的 cancellation、timeout、redaction 和 audit，不得自行创建旁路请求。

## 5. Provider Registry

### 5.1 Registry 组成

```text
ProviderRegistry
  ├─ PresetRegistry
  ├─ AdapterRegistry
  ├─ CredentialResolver
  ├─ CatalogResolver
  └─ CapabilityPolicy
```

- `PresetRegistry` 返回内置 preset 和自定义 preset 的静态约束。
- `AdapterRegistry` 根据 `ApiProtocol` 找到唯一 adapter。
- `CredentialResolver` 根据 instance 的 AuthBinding 读取 secret，返回零化内存对象。
- `CatalogResolver` 返回缓存目录、手动模型和发现结果，并标明来源和时间。
- `CapabilityPolicy` 合并 preset 默认值、catalog 值、用户覆盖和 adapter 支持，拒绝不兼容组合。

### 5.2 注册生命周期

```text
Built-in preset load
  → validate preset schema
  → register protocol adapter
  → load provider instances
  → validate base URL and auth binding
  → load model catalog cache
  → expose public status
```

注册失败只影响对应 ProviderInstance。一个损坏的 preset、profile 或 CredentialRef 不能阻断应用启动，也不能让整个 Model Profile 页面不可用。

### 5.3 Provider status

```ts
type ProviderStatus =
  | 'unconfigured'
  | 'ready'
  | 'missing-credential'
  | 'damaged-credential-ref'
  | 'unsupported-protocol'
  | 'endpoint-refused'
  | 'testing'
  | 'reachable'
  | 'unauthorized'
  | 'forbidden'
  | 'rate-limited'
  | 'offline'
  | 'disabled'
```

状态是诊断摘要，不保存 provider response body，不代表某个模型的实时可用性。连接测试单独记录 `testedAt`、model、latency 和分类结果。

## 6. 协议和能力模型

### 6.1 ApiProtocol

P0 支持以下值。

```ts
type ApiProtocol = 'openai-chat-completions'
```

设计保留以下后续值，但不在 P0 实现中假装可用。

```ts
type FutureApiProtocol =
  | 'openai-responses'
  | 'anthropic-messages'
  | 'local-http'
```

### 6.2 ModelCapabilities

```ts
type ModelCapabilities = {
  textInput: boolean
  textOutput: boolean
  streaming: boolean
  reasoning: boolean
  toolCalling: boolean
  structuredOutput: boolean
  vision: boolean
  audio: boolean
  embeddings: boolean
  maxContextTokens: number | null
}
```

能力来源必须可追溯。

```ts
type CapabilityValue<T> = {
  value: T
  source: 'preset' | 'catalog' | 'user'
  observedAt: string | null
}
```

第一期模型能力只影响 UI 提示、参数校验和 adapter request shaping。能力声明不能授权模型访问新的 Terminal capability。

### 6.3 Reasoning effort

```ts
type ReasoningEffort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh'
```

Reasoning effort 只有在 model capability 声明支持且 adapter 能表达时才进入请求。否则 UI 显示不支持并拒绝提交，不把未知值静默写进 provider body。

### 6.4 兼容矩阵

| 能力 | P0 | P1 | P2 |
| --- | --- | --- | --- |
| 文本输入输出 | ✅ |  |  |
| SSE streaming | ✅ |  |  |
| Cancel | ✅ |  |  |
| API Key | ✅ |  |  |
| Reasoning effort |  | ✅ |  |
| Model discovery |  | ✅ |  |
| Anthropic Messages |  | ✅ |  |
| OpenAI Responses |  | ✅ |  |
| OAuth device flow |  |  | ✅ |
| 多账号路由 |  |  | ✅ |
| Tool calling |  |  | ✅ |
| Vision/audio |  |  | ✅ |

## 7. 认证和 Credential Provider

### 7.1 AuthMethod

```rust
pub enum AuthMethod {
    None,
    ApiKey,
    BearerToken,
    OAuthDevice,
}
```

P0 只实现 `None` 和 `ApiKey`。`BearerToken` 只作为协议层内部表示，不允许用户把任意 token 直接写入普通配置。OAuth 通过 Provider Plugin 单独实现，不能复用 API key 的删除和刷新语义。

### 7.2 CredentialRef

Provider instance 保存如下公开引用。

```json
{
  "formatVersion": 2,
  "provider": "vault",
  "version": 3,
  "kinds": ["apiKey"],
  "profileId": null
}
```

现有项目使用 `password` kind 兼容 model secret。迁移设计允许新增规范化的 `apiKey` kind，但必须兼容读取旧的 `password` kind，升级过程中不得强制重新输入 key。

### 7.3 读取流程

```text
ai_generate(profileId)
  → load profile
  → load provider instance
  → validate protocol and endpoint
  → resolve CredentialRef in Rust
  → read secret into Zeroizing<String>
  → build adapter request
  → send and stream
  → drop secret and request
```

任何一步失败都不返回 key、CredentialRef 原文或 provider 原始响应。前端只得到 `hasKey`、认证状态和用户可读的错误分类。

### 7.4 写入和轮换

```text
write new generation
  → read back exact bytes
  → atomically update instance credential_ref
  → mark old generation cleanup-pending
  → remove old generation best effort
```

使用现有 credential migration 状态机。相同 operation 重试必须返回 `AlreadyComplete`，不能重新计算 generation。cleanup 失败保留可重试 journal，并在 Provider 设置页面显示 orphaned credential 状态。

### 7.5 Team Sync

同步 payload 可以包含 preset ID、instance display name、base URL、protocol、model catalog override 和 profile 参数。同步 payload 禁止包含 API key、OAuth token、系统 Provider 原文和本地 profile binding。接收端创建 `needs-credential` 状态，由用户在本机重新绑定。

## 8. 数据库设计和迁移

### 8.1 目标表

```sql
CREATE TABLE ai_provider_instances (
  id TEXT PRIMARY KEY,
  preset_id TEXT NOT NULL,
  name TEXT NOT NULL,
  protocol TEXT NOT NULL,
  base_url TEXT NOT NULL,
  auth_method TEXT NOT NULL,
  credential_ref TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  allow_plaintext_loopback INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unconfigured',
  status_detail TEXT,
  last_tested_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE ai_model_catalog (
  provider_instance_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  display_name TEXT,
  source TEXT NOT NULL,
  context_window INTEGER,
  max_output_tokens INTEGER,
  capabilities_json TEXT NOT NULL,
  reasoning_efforts_json TEXT NOT NULL,
  deprecated_at INTEGER,
  observed_at INTEGER NOT NULL,
  PRIMARY KEY (provider_instance_id, model_id),
  FOREIGN KEY (provider_instance_id) REFERENCES ai_provider_instances(id) ON DELETE CASCADE
);

CREATE TABLE ai_model_profiles_v2 (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  provider_instance_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  reasoning_effort TEXT,
  temperature REAL,
  max_output_tokens INTEGER NOT NULL,
  timeout_ms INTEGER NOT NULL,
  streaming INTEGER NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (provider_instance_id) REFERENCES ai_provider_instances(id) ON DELETE RESTRICT
);
```

表名可以按项目当前 migration 约定落成增量列迁移。`ai_model_profiles_v2` 是逻辑目标名，若项目不允许表重命名，就在原表增加 `provider_instance_id`、`reasoning_effort` 等列并保留兼容列直到下一次大版本。

### 8.2 旧数据迁移

1. 为每个旧 profile 创建稳定的 ProviderInstance ID，建议 `provider-instance:<profileId>`，避免多次迁移产生重复 instance。
2. 从旧 `provider` 解析 preset。已知值映射到内置 preset，未知值映射到 `custom-openai-compatible`。
3. 将旧 endpoint 复制到 instance 的 `base_url`，保留原 path 和 query，重新执行 endpoint policy。
4. 将旧 profile 的 `secret_ref` 原样迁移到 instance。不得读取 secret 进行重写。
5. 将旧 provider、endpoint 和 `secret_ref` 作为兼容快照保留，直到新 profile 的字段级校验成功。
6. 新 profile 指向 instance，保留原 profile ID、名称、model ID、采样参数和 enabled 状态。
7. 迁移完成后执行读回检查，包括 profile、instance、CredentialRef 和公开状态。
8. 任一步失败时保留旧表和备份，状态为 `migration-required`，不得删除原行。

### 8.3 回滚

回滚只回退公开配置和引用，不复制秘密。使用现有升级备份与恢复契约。新版本读取旧表时必须支持加法 schema，旧版本读取新字段时保留未知字段并拒绝不兼容的 destructive migration。

## 9. Runtime 请求流程

### 9.1 连接测试

连接测试是独立的 typed command。

```rust
pub struct ProviderTestRequest {
    pub provider_instance_id: String,
    pub model_id: Option<String>,
    pub request_id: String,
}
```

流程如下。

```text
load instance
  → validate enabled, preset, protocol, endpoint
  → choose explicit model or catalog default
  → resolve credential
  → send minimal non-terminal-context request
  → classify status
  → persist only public status summary
```

测试请求不能携带 Terminal output、Host name、Session ID、命令历史或剪贴板。测试模型响应正文只在内存中消费，不进入日志。

### 9.2 生成请求

后端重新读取 profile 和 instance，比较批准快照中的 profile、endpoint、model、action、content digest 和 approval protocol version。任何不一致都返回 `ContextChanged`，不建立 socket。

### 9.3 事件协议

```ts
type AiEvent =
  | { type: 'chunk'; requestId: string; text: string }
  | { type: 'done'; requestId: string; usage?: PublicUsage }
  | { type: 'failed'; requestId: string; failure: PublicAiFailure }
```

事件必须带 requestId。Rust channel 关闭时前端只能将当前 run 标记为 `incomplete` 或 `cancelled`，不能把迟到事件写入新的 run。

### 9.4 Cancel

```text
ai_cancel(requestId)
  → lookup exact in-flight request
  → set cancellation flag
  → wake stream supervisor
  → close response body
  → emit cancelled
  → remove registry entry
```

未知 requestId 是幂等 no-op。已结束 requestId 不能影响新请求。一个全局 cancel flag 不允许存在。

## 10. 错误、重试和成本边界

### 10.1 统一错误分类

```ts
type PublicAiFailureKind =
  | 'configuration'
  | 'endpoint-refused'
  | 'missing-credential'
  | 'damaged-credential-ref'
  | 'unauthorized'
  | 'forbidden'
  | 'rate-limited'
  | 'timeout'
  | 'offline'
  | 'bad-response'
  | 'incomplete'
  | 'cancelled'
  | 'context-changed'
  | 'context-too-large'
  | 'busy'
```

### 10.2 重试规则

| 分类 | 默认重试 | 规则 |
| --- | --- | --- |
| 401 / 403 | 否 | 先检查 credential 或 model permission |
| 429 | 否 | 用户主动 Retry，尊重 Retry-After，不自动并发重试 |
| timeout | 否 | 用户主动 Retry，生成新的 runId |
| 网络断开 | 否 | 用户主动 Retry，不能自动重发可能已计费请求 |
| bad response | 否 | 显示协议不兼容，要求 Test Connection 或调整 adapter |
| cancelled | 否 | 只结束当前 run |
| context changed | 否 | 返回审批界面重新确认 |
| profile busy | 否 | 用户可以取消旧请求后重新提交 |

任何 Retry 都必须创建新 requestId 和新 runId。系统不自动重复一个已发出的模型请求，避免重复计费和重复副作用。

### 10.3 响应限制

- 输入 context 上限继续使用当前 64 KiB。
- 输出上限由 profile、model catalog 和硬上限三者取最小值。
- stream 总字节数使用现有 8 MiB ceiling。
- 日志只记录 provider ID、model ID、requestId、分类、延迟和公开 usage。usage 不存在时写 null。
- 不记录 prompt、completion、Authorization、endpoint query secret 或原始错误 body。

## 11. 前端设置和交互设计

### 11.1 页面结构

Settings / AI / Providers 使用三个层级。

```text
Providers
  ├─ Provider instance list
  │   ├─ preset icon / name
  │   ├─ protocol
  │   ├─ endpoint host only
  │   ├─ credential status
  │   └─ last test status
  ├─ Provider instance editor
  │   ├─ preset selector
  │   ├─ display name
  │   ├─ base URL
  │   ├─ auth method
  │   ├─ API key write / replace / clear
  │   ├─ discover models
  │   └─ test connection
  └─ Model profiles
      ├─ profile selector
      ├─ provider instance
      ├─ model
      ├─ reasoning effort
      ├─ output limit
      ├─ timeout
      └─ streaming
```

所有表单继续使用 shadcn/ui。密钥输入只允许写入 Credential Provider，保存后只显示 `Configured` 或 `Missing`，不能回填原值。

### 11.2 端点展示

UI 可以显示 scheme、host、port、path 和 provider 名称。对于带 query 的 endpoint 先做 secret-key denylist 检查，页面不显示疑似 token 值。模型请求前在 Context Review 中显示 provider、model 和非秘密 endpoint，防止用户把终端内容发送到错误目标。

### 11.3 模型选择

模型选择器区分三类来源。

- Preset default
- Discovered catalog
- User entered model ID

用户输入的 model ID 可以直接保存，但能力显示为 `Unknown`。Unknown 不阻断文本请求，只阻断明确依赖某项能力的参数，例如 reasoning effort 或 vision。

### 11.4 状态和空态

| 状态 | UI 行为 |
| --- | --- |
| 未配置 | 显示添加 Provider |
| 缺少 key | 显示保存 API key |
| CredentialRef 损坏 | 显示重新绑定和清理入口，不能伪装成未配置 |
| Endpoint 被拒绝 | 显示具体规则，禁止保存为可运行状态 |
| Model 未知 | 允许保存，能力显示 Unknown |
| Test 中 | 禁止重复测试，允许取消 |
| 限流 | 显示 Retry-After，不自动循环 |
| Feature disabled | 隐藏发送入口，保留配置迁移可读性 |

## 12. Model Catalog 和自动发现

### 12.1 P0 静态目录

内置 preset 可以提供静态 model catalog。目录项必须带版本和 observedAt，更新时只替换公开数据，不触碰 CredentialRef。

### 12.2 P1 自动发现

自动发现必须是用户主动触发的 action，使用独立 requestId 和连接测试相同的认证路径。发现接口返回的模型字段视为不可信数据，需要做 schema 校验、长度限制和 HTML 转义。

发现失败不清除旧目录。新目录只有在完整解析成功后才替换，部分结果进入 `partial`，并保留旧模型。

### 12.3 catalog 合并优先级

```text
adapter hard limits
  > user model override
  > discovered catalog
  > preset default
  > unknown
```

用户不能通过 catalog override 绕过 adapter 的协议限制、最大输入、输出 ceiling、endpoint policy 或安全要求。

## 13. 认证扩展和 Provider Plugin

### 13.1 Plugin 边界

Provider Plugin 可以提供 preset、认证流程、catalog discovery 和 adapter 参数映射。Plugin 不能获得 raw PTY、Session manager、Vault root key、任意 SQLite SQL 或未批准的文件系统访问。

### 13.2 OAuth 设计预留

```rust
#[async_trait]
pub trait AuthProviderPlugin: Send + Sync {
    fn method(&self) -> AuthMethod;
    async fn start(&self, request: AuthStartRequest) -> Result<AuthChallenge, AuthError>;
    async fn finish(&self, callback: AuthCallback) -> Result<CredentialRef, AuthError>;
    async fn revoke(&self, credential: CredentialRef) -> Result<(), AuthError>;
}
```

OAuth refresh token 仍然只进 Credential Provider。UI 只显示账号标识、过期时间和可撤销状态。浏览器回调、设备码和 token refresh 的具体实现进入单独 ADR 和平台验收，不在 P0 设计中伪装成已实现。

## 14. 迁移、导入导出和备份

### 14.1 导出

导出文件包含 preset ID、instance 公开字段、profile 公开字段、model catalog override 和 `credentialRef` 的迁移占位信息。导出文件不能包含 API key、OAuth token、系统 Provider profile binding 或测试响应。

### 14.2 导入

导入先解析和预览公开配置，再创建 instance 和 profile。导入过程中若发现同 ID、同 preset、不同 endpoint，进入冲突列表。用户选择复用、创建副本或跳过。

导入不会自动覆盖本地 CredentialRef。用户完成导入后，页面显示 `needs-credential` 并提供重新绑定操作。

### 14.3 备份

数据库备份保留公开配置和 CredentialRef。Vault 备份沿用现有加密文件和 restore contract。跨设备恢复后，系统 Provider 引用必须显示为 `needs-rebind`，不能尝试使用原设备 profile ID。

## 15. 安全和威胁模型

| 威胁 | 防护 |
| --- | --- |
| renderer 读取 API key | key 只在 Rust CredentialResolver 中读取，禁止 read-secret IPC |
| endpoint SSRF | HTTPS 或 loopback HTTP，拒绝 userinfo、secret query、危险 redirect |
| Provider response prompt injection | 只作为不可信文本显示，不提升 Terminal capability |
| 恶意 model catalog | schema 校验、长度限制、来源标记和 UI 转义 |
| 误发到错误 Provider | approval snapshot 绑定 profile、instance、endpoint、model 和 digest |
| 重复计费 | Retry 使用新 requestId，系统不自动重发已发送 body |
| 日志泄密 | typed public error、body 丢弃、secret scan、artifact scan |
| 供应商插件越权 | capability allowlist，不能拥有通用 Tauri IPC |
| 旧配置破坏 | additive migration、备份、读回、失败保留旧数据 |
| AI 影响 Core | feature gate、独立 supervisor、无 AI 时无 network path |

## 16. 生产入口和文件规划

### 16.1 Rust

```text
src-tauri/src/ai/
├─ mod.rs                 # typed commands、Runtime、公共 DTO
├─ provider.rs             # ProviderRegistry、ProviderInstance
├─ preset.rs               # 静态 preset registry
├─ catalog.rs              # ModelDefinition、catalog cache
├─ profile.rs              # profile 兼容读取和目标读取
├─ credential.rs           # CredentialResolver、AuthBinding
├─ adapter.rs              # ProtocolAdapter trait
├─ adapters/
│  └─ openai_chat.rs       # P0 OpenAI-compatible adapter
├─ transport.rs            # reqwest、SSE、cancel、timeout
├─ endpoint.rs             # endpoint policy、canonicalization
├─ errors.rs               # public failure taxonomy
└─ audit.rs                # 非秘密运行事件
```

### 16.2 Frontend

```text
packages/frontend/src/features/ai/
├─ provider-registry.ts        # public provider DTO and selectors
├─ provider-presets.ts         # UI preset metadata
├─ provider-settings.ts        # form and mutation boundary
├─ model-catalog.ts            # catalog state and source labels
├─ model-profile.ts            # profile compatibility layer
├─ ai-ipc.ts                   # typed invoke/channel wrappers
├─ ai-run-state.ts             # run reducer and cancellation
├─ context-review.ts            # approved context
└─ endpoint-policy.ts           # user-facing preflight explanation
```

### 16.3 Database

优先复用 `packages/frontend/src/service/database/connection-schema-core.ts` 和现有 column migration 机制。涉及 Rust startup 读取的 schema 必须同时在前端 schema、Rust 读取 DTO、upgrade harness 和 restore tests 中登记。

## 17. 实现任务和依赖

### Phase P0-A · 契约和数据模型

| 任务 | 文件范围 | 验收 |
| --- | --- | --- |
| P0-A1 | 68 设计、69 ADR、类型定义 | DTO、状态、错误和 schema 字段冻结 |
| P0-A2 | provider/preset/catalog/profile Rust 模块 | 单元测试覆盖 registry 和 capability merge |
| P0-A3 | schema migration | 旧 profile 迁移、失败保留、回滚读回 |
| P0-A4 | frontend public DTO | 不返回 secret，现有页面继续读取 |

### Phase P0-B · Runtime 接线

| 任务 | 文件范围 | 验收 |
| --- | --- | --- |
| P0-B1 | OpenAI adapter 抽取 | 现有 SSE 测试全部通过，协议逻辑不重复 |
| P0-B2 | ProviderTest command | 无 terminal context，状态分类和 timing 正确 |
| P0-B3 | generate/cancel 绑定 registry | profile snapshot、requestId、cancel 和 late event 测试 |
| P0-B4 | API key rotation | generation、read-back、cleanup 和 crash retry |

### Phase P0-C · UI 和数据边界

| 任务 | 文件范围 | 验收 |
| --- | --- | --- |
| P0-C1 | Provider Settings | preset、instance、endpoint、key 状态、测试连接 |
| P0-C2 | Model Catalog | 静态目录、手动模型、Unknown 能力 |
| P0-C3 | Model Profile | instance/model 选择和参数校验 |
| P0-C4 | 导入导出 | 公开字段、needs-credential、冲突预览 |

### Phase P1 · 能力和发现

P1 包含 reasoning effort、动态 model discovery、Anthropic adapter、OpenAI Responses adapter、provider health 和 catalog cache versioning。每一项都必须复用 P0 Runtime。

### Phase P2 · 认证和路由

P2 包含 OAuth Plugin、多账号、账号选择、限额感知和路由策略。P2 不得改变 P0 的 CredentialResolver 和公共错误边界。

## 18. 测试策略

### 18.1 Rust 单元和集成

- preset schema、registry duplicate、adapter lookup、capability merge。
- endpoint policy、redirect、query secret、canonical endpoint。
- CredentialRef none/valid/damaged/provider unavailable。
- profile migration old/new、duplicate instance、rollback、backup。
- OpenAI body、SSE comments、keep-alive、bad delta、`[DONE]`、response ceiling。
- 401、403、429、5xx、timeout、cancel、late chunk、duplicate requestId。
- key 不进入 error、trace、serialized DTO 和 fixture artifact。

### 18.2 Frontend 测试

- Provider/instance/profile CRUD 与 selector。
- public DTO 不含 key，damaged ref 不显示为 empty。
- 表单 endpoint、model、reasoning 和 output limit 校验。
- Context approval 目标绑定、digest、切 Host、切 profile、重复确认。
- Retry 使用新 runId，cancel 不影响其他 run。
- feature-off 不渲染可发送入口，Core 仍可启动。

### 18.3 受控 HTTP 端到端

使用本地 fake HTTP server，覆盖成功流式、非流式、401、403、429、timeout、断流、坏 JSON、redirect 和超大响应。每个 case 都检查收到的 request 不含未经批准的 context 和不应出现的 header。

### 18.4 真实 Provider

真实 Provider 只使用获准的非敏感测试 profile。结果记录 provider、model、candidate commit、source fingerprint、runId、分类、延迟和 cleanup。没有真实 key 或网络环境时标记 `NOT_RUN` 或 `BLOCKED_EXTERNAL`。

### 18.5 Isolation 和 release

继续运行 `scripts/check-ai-isolation.mjs`。新增 schema、provider、adapter 或 workflow 后必须重新验证 feature-off binary、bundle、source-size、Cargo.lock 和三平台构建。

## 19. 交付门禁

实现者完成 P0 后必须同时满足以下条件。

```text
PROVIDER_SCHEMA_PASS
LEGACY_PROFILE_MIGRATION_PASS
OPENAI_COMPATIBLE_FAKE_HTTP_PASS
REAL_CREDENTIAL_BOUNDARY_PASS
NO_SECRET_IN_IPC_LOGS_ARTIFACTS
STREAM_CANCEL_LATE_EVENT_PASS
FEATURE_OFF_CORE_PASS
FRONTEND_TYPECHECK_LINT_PASS
RUST_TESTS_PASS
```

以下状态单独记录，不得折算成 P0 PASS。

```text
REAL_MODEL_E2E
OAUTH_PROVIDER
ANTHROPIC_ADAPTER
OPENAI_RESPONSES_ADAPTER
WINDOWS_CREDENTIAL_MANAGER
LINUX_SECRET_SERVICE
```

## 20. 未决问题

1. Team Sync 是否同步 provider instance 的完整 base URL，还是只同步 preset 和用户选择的公开 alias。
2. `apiKey` 是否在下一次 schema version 统一替换旧的 `password` kind，还是长期保留兼容读取。
3. 内置 preset 是否允许随应用版本更新，还是需要签名的远程 catalog。
4. P1 是否先实现 Anthropic Messages，取决于首批真实 Provider 的使用比例。
5. OAuth callback 是否使用系统浏览器回调，还是设备码流程。这个决定需要单独平台安全评审。
6. 多账号是否需要账号级配额与路由，还是只做用户手动选择。

这些问题不阻断 P0 的 Provider Core 和 OpenAI-compatible adapter。它们必须在进入对应 P1/P2 切片前形成新的 ADR 修订。

