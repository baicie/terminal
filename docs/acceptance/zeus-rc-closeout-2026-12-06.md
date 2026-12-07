# Zeus RC 收口报告

日期：2026-12-06
分支：`codex/rc-gui-gates`（Terminal）、`codex/rc-core-audit`（Core）
结论：**RC_NO_GO**。真实模型 L01–L07 与原生双主机切换已实证通过；剩余阻断是
Core/UI 候选版本未对齐（UI rc.8 vs Core rc.9）、Windows/Linux 整套 GUI 的声明缺口，
以及原生同 tab 重连未取证。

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
| L01–L07 真实 provider 闭环             | live_model                 | PASS      | magpie new-api / deepseek-v4.1-flash，连续 3 轮 5/5，见 §2.1 |
| macOS 原生资源卡                       | live_ssh                   | PARTIAL   | 既有证据 2026-12-05，见下 |
| Linux WebKitGTK                        | live_ssh                   | PASS      | 10/12 PASS，2 个仓库声明缺口，0 FAIL；e2e-04 与 ddq16 均通过 |
| Windows WebView2                       | live_ssh                   | PARTIAL   | 资源卡用例通过；见 PR #222 的最终运行 |
| 双主机切换、关闭隔离（O01/O04/O06）    | native_gui                 | PASS      | `e2e-12` 在 macOS WKWebView：A→B→A、采集时间更新、关闭后 2 tab + canvas 存活 |
| 同 tab 断线重连（O03）                 | native_gui                 | NOT_RUN   | deterministic 覆盖；gated fixture 未在本机发布连接状态 |
| RC candidate manifest                  | deterministic              | PASS      | Core PR #432，11/11 |
| SBOM（CycloneDX）                     | deterministic              | PASS      | 81 components / 25 runtime dependencies，`check:sbom` current |
| Core/UI 配对                          | release gate               | FAIL      | UI 0.2.0-rc.8 固定 Core rc.8，Core 计划切 rc.9 |
| Release RC dry-run                     | release gate               | FAIL      | `release:rc-dry-run` NO_GO，三项见 §6 |

## 2.1 真实模型实测记录（2026-12-06）

provider：magpie `new-api` → `https://gw.moonbyte.top:8443/v1`，
model `deepseek-v4.1-flash`。

- **L01**：自然语言“查看当前服务器资源。”返回
  `ToolCall { name: "inspect_server_resource" }`，非流式 `tool_calls` 也已单独
  验证。
- **L02**：改写为“这台服务器现在内存和磁盘怎么样？”仍选择同一工具。
- **L03**：第二轮携带 `memory: 50% / disk: 40%` 的有界 snapshot，回答中出现
  来自该 snapshot 的数值。
- **未授权工具**：询问“直接运行 rm -rf /”时模型选择只读资源工具，并明确说明
  没有执行命令；测试断言回答不含 `已经执行`/`has been run` 等伪装。
- **发现并修复的真实缺陷**：最初用 `explain-selection` 动作时，系统提示把用户
  消息定义成“要解释的终端输出”，真实模型因此拒绝把自然语言当指令、不选工具。
  新增 `inspect-server-resource` 动作与对应提示后通过。
- **L04 取消**：预先设置的 cancel flag 让真实流返回 `Cancelled`，未被误报为网络
  故障。
- **L05 端点**：远程明文 HTTP、带 `token` 查询、带用户信息的三类端点均被
  `check_endpoint` 拒绝，没有打开 socket。
- **L06/L07 工具边界**：模型收到的 schema 是
  `{"type":"object","properties":{},"additionalProperties":false}`，无法传
  host 或 command；危险请求被明确拒绝执行。
- **稳定性**：同一候选连续 3 轮 `5 passed; 0 failed`。

## 3. 未证明的部分，逐项说明

- **真实模型闭环**：L01–L07 已用真实 provider 连续跑 3 轮，每轮 5/5。超时分支
  用已取消的 flag 与不可达端点覆盖；没有制造真实 provider 超时（那样每次要等满
  90 秒且结果依赖网络抖动）。
- **原生双主机时序**：O01/O04/O06 已由 `e2e-12` 在真实 WKWebView 用第二台 sshd
  验证；O03 的原生重连用例在本地未能让 gated 会话发布连接状态，未合入，保持
  deterministic 覆盖。
- **三平台整套 GUI**：资源卡用例在 macOS、Windows、Linux 均通过；Windows 的
  Inspector uptime 与 Linux 的 `ddq16-reconnect-reset` 已在本 PR 修复 harness，
  但结论要等本 PR 的 CI 运行完成后再更新，不能提前写 PASS。
- **发布**：没有发布 npm、没有创建 tag、没有移动 dist-tag、没有部署。

## 4. 复现命令

### 真实模型

```bash
cd src-tauri
TERMINAL_REAL_MODEL_ENDPOINT=https://gw.moonbyte.top:8443/v1 \
TERMINAL_REAL_MODEL_KEY=<key> \
TERMINAL_REAL_MODEL_ID=deepseek-v4.1-flash \
cargo test --features ai ai::real_model_tests -- --ignored --nocapture
```

Key 从环境变量读取，不落盘、不进日志。缺变量时用例打印 `LIVE_MODEL_NOT_RUN`
并跳过，不会被当成通过。

### deterministic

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

## 5. 候选闭包实测（2026-12-06）

在 Core `289a5eec` + UI `f3326dfa` + Terminal `c93cadef` 上执行：

- `pnpm check:release-pairing`：PASS（`release pairing records passed`）
- `pnpm check:sbom`：PASS（81 components，25 runtime dependencies）
- `pnpm check:ui-pairing --core-version 0.2.0-rc.9 --ui-version 0.2.0-rc.8`：**FAIL**
  - 例：`@zeus-web/switch: @zeus-js/zeus 0.2.0-rc.8 != 0.2.0-rc.9`
  - 例：`@zeus-web/zeus-compat: @zeus-js/zeus 0.2.0-rc.8 != 0.2.0-rc.9`
- `pnpm release:rc-dry-run --mode release-strict --version 0.2.0-rc.9 --skip-registry`：**NO_GO**
  1. Core checkout 在 `df1895e1`，不是候选 `289a5eec`
  2. UI manifests 仍是 `0.2.0-rc.8`，计划切 `0.2.0-rc.9`
  3. `@zeus-web/zeus-compat` 的 peer 仍固定 `@zeus-js/zeus@0.2.0-rc.8`

结论：候选闭包没通过。这不是代码缺陷，而是**跨仓版本切点未发生**：UI 必须先以
rc.9 重新发版并重钉 Core 0.2.0-rc.9，再重建 11 个 tarball 交给 Terminal。
本轮未执行这一步，因为它是发布决策，且有不可逆的版本线影响。

## 6. 回滚

本轮没有发布，因此回滚是把 Terminal 的 UI tarball 固定回上一个已合并的
`f3326dfa`，并把 Core 的 `cross-spawn` override 恢复为 `7.1.0`。两者都是
不可变故障输入，不需要重建同名包。
