# Zeus RC 收口报告

日期：2026-12-06
分支：`codex/rc-gui-gates`（Terminal）、`codex/rc-core-audit`（Core）
结论：**RC_NO_GO**。原因是真实模型端点未授权，L01–L07 无法用真实 provider 取证。

本文件只记录实际发生的事。`PASS` 表示指定 source、runner 和断言全部满足；
`NOT_RUN` 表示缺运行环境或授权；`PARTIAL` 表示范围必须按括号内说明理解。

## 1. 改动

### Core（zeus `codex/rc-core-audit`）

| 内容             | 结果                                                                 |
| ---------------- | -------------------------------------------------------------------- |
| 生产依赖审计     | `cross-spawn` `7.1.0` → `7.1.2`，high/critical 归零                   |
| 锁文件           | 只改 override 与三处解析点，未全量刷新                               |
| frozen install   | PASS                                                                 |
| `pnpm check`     | PASS                                                                 |
| `pnpm lint`      | PASS                                                                 |
| `check:structure`| PASS（6 domains / 38 packages）                                      |
| release pairing  | PASS                                                                 |
| 剩余审计项       | 3 × `minimatch`（1 low、2 moderate），均为 eslint 链，未隐藏         |

7.1.2 的依据：7.x 最新补丁，满足 advisory 的 `>=7.1.1`，保留 Node `>=8`，
并在 7.1.1 的 cmd.exe 转义修复之上补了 Windows 批处理路径。8.0.0 是 ESM-only
且要求 Node 22.13，超出当前 MSRV。

### Terminal

| 内容                        | 结果                                                              |
| --------------------------- | ----------------------------------------------------------------- |
| 受控资源工具                | `inspect_server_resource`，零参数，宿主注入 host/session/requestId |
| tool call 识别               | 流式与非流式都识别；未注册名称一律不路由                          |
| 两阶段编排                  | 工具执行完成后以有界结果发起第二轮，两轮按序 await                |
| 改用受控 tab                 | 工具在执行时读取活动 tab，不是请求发起时的 tab                     |
| 无 SSH 会话                 | 拒绝并返回明确原因，不伪造读数                                    |
| owner 切换首探               | 修复：`drained` 改为每个 binding 独立；O01 先失败后通过            |
| uptime harness oracle        | 按远端 OS 选择 Darwin/Linux/Windows，不再无条件 `sysctl`           |
| ddq16 控件竞态               | 读写前等待两个输入挂载，并在写入后断言字段值                      |

## 2. 证据状态

| 场景                                   | 数据源                     | 状态      | 说明 |
| -------------------------------------- | -------------------------- | --------- | ---- |
| 受控工具注册与名称白名单               | deterministic              | PASS      | Rust 单测与 runner 测试 |
| 工具读取活动 SSH session               | deterministic              | PASS      | `resource-tool.test.ts` 4/4 |
| 无会话拒绝                             | deterministic              | PASS      | 同上 |
| 两阶段 tool turn 顺序                  | deterministic              | PASS      | `ai-runner.test.ts` 25/25 |
| O01 切换且旧探测未完                   | deterministic              | PASS      | 回归测试先失败后通过 |
| O02 / O04 / O05 / O06 / O07            | deterministic              | PASS      | `inspector-owner-lifecycle.test.ts` 6/6 |
| L01–L07 真实 provider 闭环             | live_model                 | NOT_RUN   | 无授权 endpoint 与脱敏 trace |
| macOS 原生资源卡                       | live_ssh                   | PARTIAL   | 既有证据 2026-12-05，见下 |
| Linux WebKitGTK                        | live_ssh                   | PASS      | 10/12 PASS，2 个仓库声明缺口，0 FAIL；e2e-04 与 ddq16 均通过 |
| Windows WebView2                       | live_ssh                   | PARTIAL   | 资源卡用例通过；见 PR #222 的最终运行 |
| 双主机与同 tab 重连原生时序            | native_gui                 | NOT_RUN   | 单测覆盖，未做原生双主机 |
| RC candidate manifest                  | deterministic              | PASS      | Core PR #432，11/11 |
| Release preflight / canary dry-run      | CI                         | NOT_RUN   | 需在 Core PR #432 CI 上取证 |

## 3. 未证明的部分，逐项说明

- **真实模型闭环**：本机没有授权 provider 端点，也没有可脱敏的 tool-call trace。
  工具链、白名单、宿主注入与两阶段顺序由 deterministic 测试覆盖，但不能写成
  `LIVE_MODEL_PASS`。
- **原生双主机时序**：O01/O03 由可控 Promise 覆盖；真实桌面只有一个活动 SSH
  tab 的 fixture，没有第二个同时在线的主机。
- **三平台整套 GUI**：资源卡用例在 macOS、Windows、Linux 均通过；Windows 的
  Inspector uptime 与 Linux 的 `ddq16-reconnect-reset` 已在本 PR 修复 harness，
  但结论要等本 PR 的 CI 运行完成后再更新，不能提前写 PASS。
- **发布**：没有发布 npm、没有创建 tag、没有移动 dist-tag、没有部署。

## 4. 复现命令

```bash
# Terminal：工具链路、owner 与 GUI harness
cd packages/frontend && pnpm exec vitest run src/features/ai src/features/genui
cd ../.. && pnpm --filter=@terminal/frontend typecheck
node scripts/check-source-size.mjs
cd src-tauri && cargo test --features ai ai::

# Core：依赖审计与候选清单
cd /path/to/zeus && pnpm install --frozen-lockfile
pnpm audit --prod --audit-level=high --registry=https://registry.npmjs.org
pnpm rc:candidate:verify -- --manifest temp/rc-candidate-fixture/manifest.json
```

## 5. 回滚

本轮没有发布，因此回滚是把 Terminal 的 UI tarball 固定回上一个已合并的
`f3326dfa`，并把 Core 的 `cross-spawn` override 恢复为 `7.1.0`。两者都是
不可变故障输入，不需要重建同名包。
