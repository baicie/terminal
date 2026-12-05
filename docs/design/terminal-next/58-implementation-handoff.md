# Terminal Next 实施交接

**设计基线**　2026-12-03，`main@f0bdfb04`。本篇及 59～62 是交给 ds4.1-f 的实施规格。源码状态来自此提交；候选验收来自 [Phase VI 报告](57-phase-vi-release-delivery.md)。后续切片改变源码时，按新提交重新判定。

## 第一条任务

先领取 [执行表](62-delivery-plan.md) 的 L1。在现有日志页实现连接历史的稳定分页，保留收藏、删除和清理语义。这是一个独立可测的入口，也为后续四来源日志提供第一份真实数据。第二个独立入口是 A1 的 AI 本地编辑预览。每次只把一行任务及它链接的专题交给实现者。

## 设计与源码的对应关系

| 蓝图范围 | 此基线可复用的生产入口 | 本次设计规定的下一步 |
| --- | --- | --- |
| S1 首次本地输入、S2 查找主机、双 Pane、工作区恢复 | `layout/main-layout-content.tsx`、`features/connection-explorer`、`features/terminal`。已有跨进程恢复后 SSH 证据 | [工作台](59-workbench-and-logs.md)，核对首帧、实际终端列数、输入焦点和管理态 |
| S3 首连、成功后询问保存、Vault、HostKey、跳板身份 | `view/hosts/use-save-after-auth.ts`、`service/credential-resolver.ts`、`src-tauri/src/ssh_host_key.rs` | [凭据](60-credentials-and-migration.md)，补临时试连、系统存储、跨后端变更和恢复 |
| S4 SFTP、队列、Pin/Follow、关闭 Dock 后继续 | `view/sftp`、`service/sftp-transfer-queue.ts`、`src-tauri/src/sftp.rs`。两 Host 隔离已有字节级记录 | [工作台](59-workbench-and-logs.md)，保留进行中任务的资源所有权，补来源可辨的传输活动 |
| Snippet、日志、设置、全局搜索 | `features/extensions/snippet-dock-extension.ts`、`view/app-logs`、`view/settings`、`components/command-palette` | [工作台](59-workbench-and-logs.md) 与[扩展契约](61-extensions-ai-inspector.md)，统一查找和查看，保留既有深链 |
| 管理配套 | Host/OpenSSH Import、Known Hosts、转发、串口、Team/Sync 已有独立入口 | 复用已有服务；工作台验收包含旧入口、凭据隔离和工作区切换，详见 59 |
| UX-2b 系统 Provider | Registry 已知四个名字；`credential-ref.ts` 和 Rust 模型 profile 解析仍有 Vault 专用判断 | [存储和升级协议](60-credentials-and-migration.md)，分别实现和验证三个适配器 |
| UX-3 可信内置扩展 | Manifest、Registry、Capability Gateway、Snippet Dock 已在源码 | [扩展契约](61-extensions-ai-inspector.md)，验证真实启停及资源释放；跨权限操作收口到独立领域命令 |
| S5 可选 AI、只读 Inspector | AI Dock、Rust HTTP/流式通路、Inspector Dock 和 SSH exec 通路已存在 | [AI 与 Inspector](61-extensions-ai-inspector.md)，补可编辑审批、真实模型、平台能力与真实远端证据 |
| 数据恢复、公开发布、七天使用 | SQLite 和 Vault 备份恢复、升级及分级发布已具备基础 | [交付计划](62-delivery-plan.md)，把改动绑定到新候选，分别验收 Core、Plus 和签名分发 |

表内前端路径以 [前端源码](../../../packages/frontend/src) 为根，Rust 路径以仓库为根。产品目标和非目标见 [00](00-product-blueprint.md)，资源所有权见 [02](02-architecture-and-invariants.md)，视觉尺寸与参考图映射见 [03](03-ui-ux-blueprint.md)。[01](01-current-state-and-gap.md) 和 [10](10-pr-implementation-plan.md) 的基线在 11 月 16 日，其“尚无实现”需对照此表和当前源码。13～57 是有日期的交付记录。遇到状态差异先找生产调用方及对应测试，再更新实现任务。

## 现有开放决策在此次实现中的取值

对应 [12 第 5 节](12-final-review-and-open-decisions.md)。下列是实现默认值；涉及发布身份或组织策略的决定仍由实际负责人作出。

| 原决策 | 实现者采用的边界 | 何时另行决策 |
| --- | --- | --- |
| 1 品牌与 Identifier | 使用现有产品身份；Terminal Next 是工作台设计名 | 新名称、标识和签名主体确定后才执行 [08](08-data-security-migration.md) 的身份迁移 |
| 2 Core 与 AI | Core 独立验收；可选构建即便编入 AI 也必须允许关闭、无模型离线启动 | 发布哪个发行配置由发布负责人选择 |
| 3 默认凭据后端 | Vault 默认；每个通过资格验证的系统后端由用户显式选择 | 切默认和批量迁移需另行决定 |
| 4 Linux | 参加 GUI、安装和运行验收；DEB 与 AppImage 各自记录 | Linux 公开支持范围随对应产物证据确定 |
| 5 团队和云同步 | 维持既有数据格式和入口；导出、同步与恢复不得新增秘密传播路径 | 团队平台重构独立立项 |
| 6 AI 数据 | 用户明确选中的片段可编辑，逐次审阅并发送；历史、剪贴板及整屏输出没有隐式读取路径 | 扩充来源需新增来源授权和测试 |
| 7 扩展 | 首个实例沿用现有 Snippet Dock，固定编入的可信代码 | 社区扩展需要独立隔离架构 |
| 8 分屏 | Core 以每组双 Pane 为验收范围 | 四格需新 SplitTree、焦点和恢复规格 |
| 9 取消传输 | 排队可取消；进行中按当前底层能力显示，最终结果由传输服务确认 | 实现服务端可验证的安全中止后才能开放运行中取消 |
| 10 GUI 准入 | 用仓库现行 required checks，加逐 spec、逐平台的真实 verdict | GitHub 保护规则属仓库管理决策 |

## 原实施计划逐项交接

原始计划有 19 个编号。右列指向 [62 的任务](62-delivery-plan.md) 或已有决策，已有实现的任务从回归验证开始。

| 原任务 | 当前处理 |
| --- | --- |
| TN-DESIGN-00、TN-DESIGN-01 | 设计入口、10 张桌面图和旧稿归档已存在；本次从 58～62 继续，历史 PR 保留原日期 |
| TN-UX1-01、TN-UX1-02 | W1、W4 核对真实画布与平台 UI；D2 包含物理输入、IME 及七天使用 |
| TN-UX1-03、TN-UX1-04 | 单 Dock、自然 EOF/重复 SFTP 和布局回弹已有实现记录。W1、X1 复用已有用例守护实际会话和传输 |
| TN-CORE-01 | C2、X2、A2、I1 在各自真实入口检查资源权限；既有主窗口权限见 [08](08-data-security-migration.md) |
| TN-UX2A-01、TN-UX2A-02、TN-UX2A-03 | C1～C3、C7、C8 从现有首连、Registry 和 Vault 迁移接入读写、恢复及导入 |
| TN-UX2B-01 | C4～C6 各自做原生适配与平台资格；实际可用状态进入 C7 |
| TN-UX3-01、TN-UX3-02、TN-UX3-03 | X1 验证内置扩展和 Snippet，X2 核对 SDK 能力与跨边界意图 |
| TN-UX4-01、TN-UX4-02、TN-UX4-03 | 复用 [Rig/MSRV 决策](14-rig-msrv-adr.md) 和现有 Rust transport；A1～A3、I1～I2 补产品链路 |
| TN-RELEASE-01、TN-RELEASE-02 | D1～D3 负责升级/回滚、签名身份、人工日用与分级准入 |

## 跨模块契约

| 资源 | 写入者 | 跨面板变化的行为 |
| --- | --- | --- |
| PTY/SSH、输入 FIFO、输出 ACK | 现有会话服务和 Rust SessionManager | 展示层引用稳定 ID。开关日志、Inspector 或 AI 不能成为关闭、重连或 ACK 的调用者 |
| SFTP worker、临时文件与 Lease | 传输队列和 Rust registry | 切 Host 后旧任务仍属于原连接；重试前复核原目标和文件身份 |
| 扩展注册项、选区和授权 | Registry 的激活代际和活动 Pane | 停用、切换或关闭后迟到回调无权发布 |
| 秘密、凭据引用、迁移记录 | 凭据服务协调 Provider 和单行事务 | 编辑草稿与已提交引用分离；同资源用条件提交，失败可恢复 |
| AI 请求、远端探测 | AI runner、Inspector probe 各自的请求 ID | 前台切换使审批失效；旧请求返回只能归属旧目标 |
| 日志视图 | 各来源发布事实，页面只订阅 | 关闭视图释放订阅；读取或导出不影响原会话、传输或保留策略 |

目标代码沿用 Tauri 2、React 19、Zustand selector、shadcn/ui、现有 Rust 异步与分平台组织方式。优先复用 [组件索引](../../shadcn-components.md)、[xterm 契约](../../xterm.md) 与现有服务。尺寸、字体、平台快捷键与三语文案随切片验收。验收矩阵现有 33 项统计发布资格；新蓝图切片分别记录实现和证据，分母不混算。
