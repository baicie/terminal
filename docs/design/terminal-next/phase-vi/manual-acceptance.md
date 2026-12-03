# 真人键盘与七天日用验收包

日期: 2026-12-03

## 状态

`MANUAL_KEYBOARD_ACCEPTANCE = NOT_RUN`

`MANUAL_7DAY_ACCEPTANCE = NOT_RUN`

Agent 只能准备环境、模板和分析日志，不能代替真人标记 PASS。

## 1. Candidate Identity

每次人工验收记录：

```
candidateVersion
sourceCommit
sourceFingerprint
binarySha256
installerSha256
operatingSystem
architecture
WebViewVersion
```

优先使用实际安装包。若只能使用 unsigned QA 包，必须明确标注
`UNSIGNED_QA_ARTIFACT`。

## 2. Windows 键盘专项

平台：Windows 11，真实物理键盘，至少一台高 DPI 显示器。

按键：

- ASCII、Shift 组合、Ctrl+C / Ctrl+D / Ctrl+Z / Ctrl+R
- Tab 补全、Backspace、Delete、Home / End、方向键
- Alt 组合、功能键
- 中文 IME、中英文切换、候选框
- Dead key
- Clipboard paste、多行粘贴
- 高 DPI、多显示器切换
- split 后 focus routing

场景：

- PowerShell
- CMD
- SSH
- Vim 或其他真实 TUI
- 可用时的 tmux

不得用 DOM 键盘事件模拟替代真实键盘证据。

## 3. 七天日用

| Day | 场景 |
| --- | --- |
| 1 | 安装、首次启动、Host 配置、Workspace |
| 2 | SSH 日常开发、命令输入、Tab/Split |
| 3 | SFTP 上传下载、多 Host 切换 |
| 4 | 休眠唤醒、网络变化、重连 |
| 5 | 用户备份、设置修改、恢复 |
| 6 | 长时间运行、多终端资源稳定性 |
| 7 | 升级候选版本（如有安装包）、整体稳定性 |

七天必须是真实日常工作，不得修改系统日期或用自动化循环冒充。

## 4. 反馈模板

```
timestamp:
platform:
candidateIdentity:
scenario:
expectedBehavior:
actualBehavior:
reproducibility:
severity:
sanitizedLogs:
```

禁止收集：

- 密码；
- 私钥；
- 完整 terminal 历史；
- 敏感 SSH 地址；
- 业务文件内容。

必要时使用现有诊断导出并先脱敏。

## 5. 缺陷分级

P0：

- 数据丢失；
- 错 Host 写入；
- 凭据泄漏；
- 安全边界绕过；
- 无法启动；
- 关键场景稳定崩溃。

P1：

- 高频键盘错误；
- Terminal 输入异常；
- 重连失败；
- 恢复失败；
- 严重资源泄漏；
- 影响日常工作的 GUI 缺陷。

P2：

- 非阻塞视觉问题；
- 低频交互问题；
- 可接受的性能优化；
- 非核心体验改进。

P0/P1 按既有准入政策处理；P2 进入维护 Backlog，不开启无限 RC 扩张。

## 6. 完成条件

只有真人完成实际行为并确认结果后，才可更新：

```
MANUAL_KEYBOARD_ACCEPTANCE = PASS
MANUAL_7DAY_ACCEPTANCE = PASS
```

若暂未执行，保持 `NOT_RUN` 并结束可自动执行工作。
