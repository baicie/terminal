# 进程与日志诊断 GenUI 验收记录

日期：2026-12-08  
范围：Terminal AI Dock 的只读进程 / 日志诊断（D1/D2/D3）

## 实现边界

- 固定 `InspectorProbeKind`：Linux/macOS/Windows 的 processes/logs；命令由
  `src-tauri/src/inspector.rs` 的白名单选择，模型和 renderer 都不能提供命令。
- 宿主上限：进程 100 行、日志 200 条、单行 2 KiB、总量 32 KiB，按 UTF-8 截断。
- 进程 Surface 使用 GenUI `Table`，日志 Surface 使用 `LogViewer`；两者都由宿主
  根据诊断数据生成，不是模型直接写 A2A UI。
- 复用 `createInspectorOwner` 的 single-flight、request id、取消和 owner 校验。
- Windows 的累计 CPU 秒数不伪装成百分比，`cpuPercent` 保持 `null`。

## 真实 macOS 结果

| 项 | 值 |
| --- | --- |
| 平台 | macOS 26 arm64 / WKWebView |
| runId | `gui-1796707770129-32889` |
| case | `e2e-14` |
| verdict | `PASS` |
| 进程 | `100` 行真实 `ps` 数据，`Collected` |
| 日志 | `198` 条真实 macOS 系统日志，`Collected`，host 标记 truncated |
| 关闭 Dock | `canvas=true`、`diagnostics=false`、`remoteTabs=1` |
| 截图 | `docs/acceptance/assets/genui-processes-macos-2026-12-08.png` |
| 截图 | `docs/acceptance/assets/genui-logs-macos-2026-12-08.png` |
| 精简证据 | `docs/acceptance/assets/genui-process-log-macos-2026-12-08.json` |

运行命令：

```bash
node scripts/run-gui-e2e.mjs \
  --no-build \
  --spec ./specs/e2e-14-diagnostics.e2e.mjs
```

## 未运行

- 日志源在不同发行版可能为空；实现保留空结果和 host note，不伪造日志。
- 三平台 live-model 不在 D1/D2/D3 范围；它们的真实模型资格仍分别记录。

## 三平台 CI

PR #231 的 Native GUI E2E 中，`e2e-14` 在三个平台均为 `PASS`：

| 平台 | e2e-14 | job 级说明 |
| --- | --- | --- |
| macOS WKWebView | PASS | 另有既有 `rc-task04-restore*` 失败 |
| Windows WebView2 | PASS | qualification 还受既有 PARTIAL 用例影响 |
| Linux WebKitGTK | PASS | 另有既有 `ddq16-reconnect-settings` / restore 失败 |

macOS CI 首次运行曾在 Data Grid 行升级前读取 `data-row-count`；PR #232 已让
spec 等待真实行出现，macOS 与 Linux 后续复跑均 `PASS`。

## 验证

- 合并后前端全量：409 files / 3556 tests 通过。
- 最终定向 GenUI/AI 与合并前定向均通过。
- typecheck、lint、source-size（924 文件）、build:budget（total 794.07 KB /
  800 KB）通过。
- Rust AI 65 passed / 5 ignored；Inspector 7 passed。
- 真实 macOS GUI e2e-14 PASS。
