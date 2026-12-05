# 连接时凭据、系统存储与跨版本恢复

**实施规格 · 2026-12-03 · 基线 `f0bdfb04`**。对象为个人 Host、SSH key 和模型 profile。旧产品的 Vault 格式、明文迁移授权、恢复与导入约束见 [05](05-ux2-credentials.md) 和 [08](08-data-security-migration.md)。

## 生产入口和兼容样本

从 [Host 表单](../../../packages/frontend/src/components/host-list/host-dialog.tsx)、[成功后保存](../../../packages/frontend/src/view/hosts/use-save-after-auth.ts)、[引用解析](../../../packages/frontend/src/service/credential-ref.ts)、[注册表](../../../packages/frontend/src/service/credential-provider-registry.ts)、[Rust 模型 profile](../../../src-tauri/src/ai/profile.rs) 和 [Rust 导入](../../../src-tauri/src/db_import/payload.rs) 开始。前端可以报告已知系统后端不可用；当前解析器只接受 Vault，模型消费端从 Vault 读取，导入另有一份解析。接入系统存储需要同步改动这些实际读写端。

| 读入数据 | UI 与解析合同 |
| --- | --- |
| 空列、旧版省略 version 的 Vault ref、当前 Vault ref | 分别得到无引用、旧键布局、指定写入代际。旧记录按原键读取；库内 version 表示秘密代际，格式演进使用单独的格式字段 |
| 已知且实现的系统 ID + 受支持格式 | 校验资源类型、当前设备/本地 profile 绑定和 kinds，再向该后端读取。分开报告不可用、用户拒绝、锁定和条目不存在 |
| 已知但未编入的后端 | 展示原后端名和重新绑定/清除引用；不得向 Vault 试读同名条目 |
| 未知 ID、未来格式/代际越界、空 kinds 或损坏 JSON | 保留原行，显示不可读原因。允许显式解除本地引用；未能识别目标时不删除外部秘密 |
| Host、SSH key、模型同时使用相同资源 ID | 命名空间分别为 host、ssh-key、model。兼容模型现有以 password kind 承载 API key 的布局；UI 显示“API 密钥” |

### 本机引用格式

历史 Vault 行保持现有序列化。系统 Provider 新行采用以下公开字段；不暴露原生条目句柄或操作系统用户名。version 始终为资源写入代际，formatVersion 单独演进。

```json
{"formatVersion":2,"provider":"system-keychain","profileId":"<local-profile-uuid>","version":3,"kinds":["privateKey","passphrase"]}
```

解析顺序为 JSON 结构 → formatVersion → 已知 provider → 代际及去重后的 kinds 合法性 → 资源允许的 kind → profile 归属 → 平台可用性。缺 formatVersion 的 Vault 行走现有解析，缺代际走 LEGACY_VERSION；未知格式停止消费。生成新行的 serializer、Rust importer 和模型引用 parser 必须共享同一组正反向测试向量。普通导出剔除 profileId，仅提示存储类型和需重绑项；只有本机服务完成验证的绑定才可作为可消费引用写入。

## 试连与正式连接

编辑器里“测试连接”使用内存草稿快照。校验目标、认证方式和凭据，再走与正式连接一致的 HostKey 与 Jump 检查。首次信任需要单独确认，指纹变化阻断；选择“仅本次信任”的实现只对本 attempt 生效。测试在独立短生命周期连接完成认证后关闭；跳过 startup command、转发、Agent forwarding、SFTP 和重连调度。展示目标、阶段、耗时和脱敏错误。它不创建业务 Tab、Host 行、Recent 成功记录或待保存提示；固定身份的已开会话继续工作。每次编辑目标、密码或跳板都递增 attempt，关闭表单撤销旧 attempt，晚到的会话立即释放。新建时使用临时 attempt ID，草稿没有数据库主键也能测试。

正式 Connect 通过现有 launcher 建 Tab，password/private key/passphrase 只归当前 attempt；Agent 不索取密码，Certificate 分开显示证书与配套私钥，跳板与目标的认证分别绑定。认证失败可改输；仅当同一个目标与 attempt 报 connected 后才询问保存。放弃、取消、关闭与切换 Host 后释放临时秘密；保存失败保留本次已建立会话并允许当前表单重试。设置和表单显示当前存储名称、可用状态、清除与重绑；清除仅影响选中资源，删除密文和解除引用的后果需明确展示。

## 原生适配器合同

目标由 Rust 凭据服务实现。UI 提交“为此 Host 保存/迁移”“使用此 Host 连接”“用此模型生成”等领域意图；Rust 按已存 owner 行和 application profile 决定存储键、后端和可读种类。新系统后端提供给消费方的是 Rust 内部 `probe/put/read/remove`，不给 WebView 新增能按任意路径或键读回秘密的命令。已有 Vault 兼容调用保持可读；新 SSH 消费入口直接把解出的值交给现有认证实现。后台阻塞 API 走 blocking pool，OS prompt 只允许在前台显式动作中发生。

原生键由稳定 app namespace、本机数据 profile 的随机 UUID、资源类型、资源 ID、generation 和 kind 组成。各段使用规范化、无歧义编码，拒绝越界 ID。profile UUID 在本地首次使用前原子创建，重启/安装升级沿用；普通导入和 Team Sync 不携带本机绑定。备份恢复需重新验证此设备的 profile 绑定及实际条目；异机恢复显示“需要重绑”。标签只用非秘密标识。后台探测不能触发解锁弹窗，用户取消显示可重试的取消状态。

| 后端 | 存放、查询与清理 | 必测失败 |
| --- | --- | --- |
| macOS `system-keychain` | Generic Password；固定 service、编码后的 account、禁同步；查询和删除均按完整主键限定。按签名应用实测更新后能否访问。[Apple 条目属性](https://developer.apple.com/documentation/security/ksecclassgenericpassword) | 锁定、拒绝访问、重复键、新构建/路径变化、签名身份变化 |
| Windows `windows-credential-manager` | 当前用户的 generic credential，TargetName 包含完整命名空间，持久性使用本机。按 UTF-8 字节存取。单 blob 有平台上限，长私钥采用同代编号分块，最后写 manifest（块数、字节数、格式）；按序回读全量后才可提交引用。[Microsoft CREDENTIALW](https://learn.microsoft.com/en-us/windows/win32/api/wincred/ns-wincred-credentialw) | 单块边界、跨块 Unicode、缺/重排块、系统拒绝、不同 Windows 用户不可见；失败仅回收本事务拥有的块 |
| Linux `secret-service` | 登录会话的 Secret Service，固定 collection 选择策略（默认 collection），以非秘密属性精确查询。collection 路径重建后按属性重查；解锁请求绑定发起窗口，取消后使迟到完成失效。[Secret Service](https://specifications.freedesktop.org/secret-service/latest/description.html) | 无 session bus、无服务、锁定、用户取消、服务重启、重复匹配；遇重名条目不任取第一项 |

Windows 写前在 journal 记预计块数与本次唯一目标前缀。每块低于 SDK 的 `CRED_MAX_CREDENTIAL_BLOB_SIZE`，按原始字节切分、拼接后才解码。对 manifest 中的数量、总长设应用上限（建议单资源单 kind 1 MiB），先验证再分配；旧 Vault 中更大条目保留可读，迁移时说明目标限制并保留旧 ref。三个后端的隔离测试只操作专用 profile 的随机测试资源。

### 拟新增的领域接口

| 调用方 / 意图 | 输入 | 结果与写入约束 |
| --- | --- | --- |
| 表单检查存储 | providerId、用户是否显式要求解锁 | 返回 supported/locked/denied/unavailable/available；后台探测不创建或删除条目 |
| 保存或重新绑定 | 已存在资源类型/ID、预期 ref、目标 provider、用户输入的 kinds、operationId | 返回新的公开 ref 或结构化失败。后端核对本地 owner 和可写状态；秘密字段仅作本次调用输入 |
| 发起 SSH / 模型请求 | Host 或模型 ID、认证类型、attempt/request ID | Rust 重读已提交行并解析引用，在认证或 HTTP 请求内部使用。会话返回现有句柄，模型返回流/错误，不返回秘密 |
| 迁移 / 恢复 | resource、预期 ref、目标 provider、operationId | 返回阶段及计数；重复调用读取对应 journal。后端自己读取源秘密，UI 只显示进度和下一步 |
| 解除引用 | resource、预期 ref、是否明确授权清理旧代 | 先条件解除引用，后处理受归属约束的密文；清理失败显示可重试。损坏行只解除关联 |

## 原子切换和崩溃重试

现有 [迁移 runner](../../../packages/frontend/src/service/credential-migration-runner.ts) 处理旧明文到 Vault。跨 Provider 迁移要增加持久 journal；既有授权迁移不在升级时自动重放。每次用户在设置中预览源、目标、资源和可用性，选定后按资源执行。journal 仅含 `operationId, localProfileId, resourceType, resourceId, expectedOldRef, targetRef, stage, plannedParts, cleanupStatus` 等非秘密元数据。操作 ID 支持幂等重试；目标代际在本资源下原子预留，单资源同一时刻至多一笔未决变更，后来的写入等待或返回冲突。

| 停止点 | 已持久化事实 | 恢复动作 |
| --- | --- | --- |
| prepared / writing | 源引用有效；已记录目标归属和代际 | 先读当前行。仍指向源时只清理本操作的未提交条目，或经原授权从头写入并验证；源不可访问则保留待处理 |
| verified | 所有 kind 已逐字节回读；SQLite 尚未切换 | 在同一 SQLite 事务中条件更新 `WHERE id = ? AND credential_ref IS ?`（按原始存储值含 NULL 比较）及 journal 状态；影响行数必须为 1 |
| committed / cleanup | 引用和提交标志均指向新代 | 重新解析并验证新后端；只清理由本事务退役且无存活引用的旧代。若因锁定不能验证则延迟清理 |
| complete / conflict | 已完成，或用户又编辑过资源 | 完成项重复运行返回已有结果；遇不同引用停止并报告冲突，不把第三方的新值回写成旧值 |

所有凭据写入口（含 clear、编辑、删除、导入）必须参与同一资源并发约束，OS 调用期间不持有 SQLite 写事务。备份明确标注所含 DB、Vault 和外部密钥的范围；若一次显式迁移仍需支持回退，在规定的回退窗口内保留旧代或提供经用户授权的受保护备份。旧代清理后，回滚包遇系统引用要明确拒绝或要求重绑。只恢复数据库文件不能重建已删系统条目。

导入保留 `reject/migrate/discard` 的既有含义。替换配置默认保留**同一身份**可读的本地引用；匹配 ID 但目标身份不同，列入预览冲突，禁止把本机凭据悄悄赋给另一主机。用户显式解除引用、授权本机重新绑定分别记数。外来 ref 仅用于提示，现有数据库原值和本机绑定需由服务端复核。模型 API key、私钥、密码不得出现在 SQLite、导出、journal、日志或测试附件。

**退出条件**：同一套 fixture 通过 TS/Rust 解析、Host/Key/Model 实际消费、导入预检和重启读回。每个适配器分别记录创建、拒绝、重启、A→B 升级、回退、移除、多 profile、并发编辑。用受控中断覆盖上表所有阶段；同一批重试两次后保留一个有效引用，失败的旧秘密仍可认证。缺签名/桌面时可独立交付接口和测试后端，实际平台资格保留未运行。
