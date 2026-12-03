# 工作台交互与 Logs & Output

**实施规格 · 2026-12-03 · 基线 `f0bdfb04`**。本篇给出页面行为与日志读模型。布局计算和设计 Token 遵循 [03](03-ui-ux-blueprint.md)，PTY、SFTP 生命周期遵循 [04](04-ux1-terminal-workspace.md)。参考资产在 [desktop](assets/reference/desktop/)，实际屏幕取证使用隔离 fixture。

## 页面与关键动作

十张图分别对应下表。Inspector 在 Hosts 管理页指主机详情，在终端右 Dock 指远端探测，两者使用各自的数据源。

| 图 / 用户入口 | 展示与操作 | 边界状态与可观察结果 |
| --- | --- | --- |
| 01 启动、Focus | 默认 Rail、Tab、终端和状态栏。无活动 Tab 显示新建本地终端。恢复失败在对应 Tab 提供 Retry | 无网、无 Host、未创建 Vault 仍能输入本地命令。折叠两侧栏、换主题后同一 shell 变量可读、同一 sessionId 继续收输出 |
| 02 Connections / Hosts | Rail 在终端内切换 Explorer；Recent 来自连接记录。管理页宽窗用列表＋详情，窄窗用 Sheet。按 Host ID 保留选中行；搜索、收藏、分组、最近成功时间、HostKey/存储状态分别呈现 | 预览一行不建连；Connect 每次意图最多开一个 Tab。批量改标签/组、导出只影响所选 ID；删除列出数量和名称后确认。空选禁用；部分失败保留失败行供重试。现有团队 Host 服从已有写权限 |
| 03 新建 SSH | 按认证方式显示字段；Summary 显示目标、端口、用户、跳板、认证种类、保存位置。试连、连接、保存配置各自有按钮 | 未提交草稿留在当前对话框；地址或身份改变会使旧试连结果失效。秘密字段无明文摘要。授权、临时会话清理和错误恢复见 [60](60-credentials-and-migration.md) |
| 04 双 Pane | Tab 栏归 Shell；Pane 标头标示 Host 与活动状态。拖动、键盘调节、双击复位复用现有 sash；关闭活动 Pane 将焦点移给存活 Pane | 同时向两个不同 shell 输出标记，输入仅到活动 Pane。切路由、调整分隔、恢复工作区后，布局与活动项读回一致。关闭最后一项回到可操作空态 |
| 05 Files | Full View 左右文件列表；Compact Dock 一次一个列表，用本地/远端标签切换。路径与固定/跟随 Host 始终可见；上传前固化来源、目标和连接身份 | 列目录失败可在原路径重试。A 上传中切 B、关闭 Dock，再打开可看到 A 的任务；B 文件内容独立校验。排队取消不创建临时文件；运行中按队列能力显示状态 |
| 06 日志 | 来源、筛选、虚拟列表、详情、复制/导出。连接历史继续支持收藏和清理 | 读游标、跟随与脱敏见下文；某个来源报错只影响该来源 |
| 07 Inspector | 进 SSH Tab 后手动打开/刷新。卡片显示目标、采样时间、来源和缺项原因 | 过期显示 stale；切 Host 不能短暂显示前一个 Host 的数值。按 [61](61-extensions-ai-inspector.md) 验收 |
| 08 AI | 一个编辑区、动作选择、Profile、来源、目标 endpoint、字节数、确认发送、结果卡 | 未选文本引导选区；未配置引导到设置。取消/重试/切换和草稿保存见 [61](61-extensions-ai-inspector.md) |
| 09 Settings | 按 General、Terminal、Appearance、Connections、Shortcuts、Security、Transfers、AI、About 导航；保留 Data、Team、扩展和高级设置入口，搜索可跳至准确控件 | 字体/主题即时预览，Save 失败保留草稿，Cancel 恢复已保存值。重连“恢复默认”删除对应 JSON 键；重启后按默认值运行。敏感控件显示锁定、未配置或平台不可用的原因 |
| 10 Palette | Commands、Hosts、Recent、Snippets、Files、Settings 提供稳定 action ID 与可用条件。保留现有 Tabs、Workspaces、历史；Files 限当前 SFTP 已访问/已列出的作用域。选择结果时再查其目标仍有效 | 输入时旧搜索结果不能覆盖新查询；按 Esc 返回原触发者。IME 组字确认不会同时执行操作。危险动作在 action owner 处确认一次；快捷键和鼠标走同一 handler |

实现外观时使用已有 shadcn 组件和语义颜色。布局使用[尺寸表](03-ui-ux-blueprint.md)，在本地 Terminal、SSH Terminal、管理页和窄窗分别验收。以实际 xterm 列数判定 1440×900 Focus ≥120、1024×768 ≥80；双侧栏进入 60 列边界时依序 Dock overlay、Explorer drawer。变窄再放宽恢复 presentation，保留用户手工关闭和保存宽度。512×370 仍有清晰关闭入口。覆盖中/英/法长标签、深浅主题、键盘焦点环、macOS 标题栏与 Windows 原生热区。图 01～10 逐图记录对应的界面、尺寸、数据来源、偏差及处置。缺少 Windows 参考图时按 Windows 真实窗口作平台验收。

管理入口的回归样本包含 OpenSSH 导入预览/错误行、Known Hosts 查看/显式信任、Port Forward 启停及端口冲突、串口不可用/拔线、工作区切换与 Team/Sync 离线。复用原路径、权限与确认框。串口和物理键盘的设备证据单列。

## 页面结构与键盘路径

| 界面区域 | 宽屏布局 | 空间不足与键盘行为 |
| --- | --- | --- |
| Shell / Files | 顶部系统标题栏与 Tab；左 Rail 和 Explorer，中间 Canvas，右 Dock，底部活动 Pane 状态。Dock 标头放 Host、Pin、关闭，文件操作在列表上方 | overlay 将焦点放到首个可操作控件，Esc 关闭最上层并返回打开它的 Pane；拖动区避开系统按钮。tab/pane、目录树、文件列表使用各自导航键 |
| Hosts / 表单 | 工具栏含搜索、组筛选、新建；列表显示名称、目标、组及最近成功；详情列出身份/HostKey/存储状态。SSH 表单按目标、认证、跳板、Summary 排列 | 窄窗先列表后详情。表单错误关联字段，第一次无效提交聚焦首错；保存失败保留未提交输入。删除/改组前复核所选 Host 仍存在及所属工作区 |
| Logs | 顶部来源和筛选 → 可滚动的行列表 → 当前行详情；导出按钮显示作用域和预计行数 | 窄窗详情进入 Sheet，关闭回原行；刷新不抢焦点。详情用等宽纯文本显示，长行可换行；未知时间/Host 可读出“未知” |
| Settings / Palette | 设置目录选中项和正文关联，搜索结果可聚焦到对应字段；Palette 打开时搜索框获取焦点，结果依类型分组显示命令、目标和快捷键 | Esc 依层关闭；选择 Settings 搜索结果后仅导航到字段，不自动改变设置。无结果保留查询并提供清空。返回终端恢复原活动 Pane |
| AI / Inspector | Dock 标头显示目标和关闭，正文上下滚动，提交/取消及刷新按钮绑定显示中的目标 | 云服务不可用时仍可关闭面板继续输入；焦点返回打开者。模型回复与 probe 的变化通过节制的状态提示播报，流式 token 不逐字打断读屏 |

批量改标签按行合并去重，移除只影响指定标签，移动组只改 `group_id`。提交以冻结的资源 ID、工作区和预期更新版本（或旧字段值）为依据，遇并发变动返回失败行及原因。同名 Host、同名文件、同名 Snippet 的 Palette 结果保留资源 ID 和所属 Host/组，选取后重新验证目标。文件结果限当前已有目录快照；服务不可用时禁用该域，避免搜索触发后台远程扫描。Settings 的 Reset、Cancel、Save 共用既有设置写入服务，旧设置键的缺失、显式 null 与默认值继续区分。

## 日志数据契约

当前 [日志页](../../../packages/frontend/src/view/app-logs/index.tsx) 调用 [getConnectionLogs(100)](../../../packages/frontend/src/service/database/connection-logs.ts)，导出按钮尚无处理函数。第一步只将该页面接入分页，保持其他使用者的原查询行为。后续按来源提供同一只读接口。以下是拟新增的内部 DTO。

```ts
type LogSource = 'connection' | 'transfer' | 'app' | 'session'
interface LogEntry {
  source: LogSource
  id: string
  observedAt: number | null
  hostId: string | null
  sessionId: string | null
  level: 'info' | 'warn' | 'error' | null
  summary: string
}
```

列表键取 `(source,id)`；同一传输的进度更新原行。时间戳按 UTC 毫秒比较、按用户区域显示；源无采集时间显示“未知”，禁止把浏览时间当历史发生时间。来源适配器返回已脱敏的列表和详情。UI 只获得可显示字段；Secret、原始异常对象和整个 session buffer 均不属于 DTO。

| 来源 | 读取与保留期 | 边界 |
| --- | --- | --- |
| Connection History | SQLite `connection_logs`；按 `started_at DESC, id DESC` 做 keyset 分页。游标保留库内原始时间值；摘要投影白名单 | 保留有收藏行的清理行为。新增兼容查询与条件索引前先查实际 schema；不覆盖原历史 |
| Transfer Activity | 订阅现有队列，行包含操作、目标身份、字节计数、终态与时间。路径在详情按需展示 | 重试生成独立 attempt，跨 Host 不合并。只在内存有记录时展示，实际完成才显示成功 |
| App Log | 现有 logger 添加受控展示 transport，只收结构化安全事件或可映射的错误码；未接入的来源提示覆盖范围 | 环形缓冲建议起始上限 1,000 行且总量 1 MiB，先到者先淘汰；超大单条截断并标示。启动时不扫描磁盘日志 |
| Session Output | 用户选择已打开的特定 Pane 并显式开始查看后，用已解析的终端显示行做只读快照/增量。限定本次查看、绑定 session 代际 | 默认关闭；脱敏后内存有界（同 App 上限），切目标清空并重新选择。重绘覆盖同一显示行；关闭释放监听，不落库、不参与 ACK、不执行控制序列 |

### 查询与交互

- 默认连接历史；用户可切换单源或在“全部”查看可合并的摘要。Session 正文只在显式查看该会话时可见。筛选维度为来源、Host、级别、时间、关键字；无来源时间的记录在末尾单列。关键字按字面匹配，SQL 参数化并转义通配符。
- 每页建议 100 条。有历史的来源按 `(time,id)` 向前取数，实时来源用单调顺序号；跨源归并按时间、source、id 稳定排序。每个源持有自己的游标及页内未消费项，只有实际消费才前移。切筛选递增 query generation，迟到响应丢弃；相同时间的两条记录均可翻到。
- 列表窗口化，选中项和滚动锚点按稳定键保留。历史倒序、最新在顶；Follow 模式切为时间正序、最新在底。用户离开底部立即暂停吸附，显示“有 N 条新记录”，点击才恢复。保留策略淘汰选中项时告知该条已过期。
- 复制针对选中行。导出使用系统保存对话框、UTF-8 JSON Lines，默认当前筛选的摘要。逐页遍历固定快照上界，长导出可取消；取消或写失败只清理本次临时文件，原有目标文件完好。Session 文本需要显式选择行并再次预览，默认导出排除。未持久化的源按导出开始时的有界快照。
- 复用 [redact-secrets](../../../packages/frontend/src/features/terminal/services/redact-secrets.ts)；结构化白名单在源头执行，复制和导出再过同一投影。任意终端文本无法保证自动识别所有秘密，导出预览允许删行/遮盖，文件路径、用户名按用户选择隐去。清理连接历史用 AlertDialog 标明“保留收藏”；其他源没有对应权限时不显示清理操作。

**验收样本**：用 251 条连接记录（含同时间戳、收藏、空 Host）、一个正在传输的 A 任务、一个失败的 B 任务、一个含测试占位凭据的错误和两个独立 shell。翻三页恰好取回 251 个不同 ID；清理后只剩收藏；切筛选、暂停 Follow 不跳行；导出的行数与快照一致、无占位凭据；取消覆盖已有文件时文件哈希不变；关闭日志后两端继续收发同一会话的输出。10,000 条合成历史下 DOM 节点随可见窗口有界，关闭视图后订阅回到基线。
