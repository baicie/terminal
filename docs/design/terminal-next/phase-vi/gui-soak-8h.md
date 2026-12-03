# 8-Hour GUI Soak Runner Contract

日期: 2026-12-03

## 状态

`GUI_SOAK_8H = NOT_RUN / BLOCKED_EXTERNAL_LONG_RUNNING_RUNNER`

现有 30 分钟与 2 小时结果有效，但不能拼接成 8 小时连续结果。

## 1. 已有结果

| 档位 | macOS | Linux | Windows |
| --- | --- | --- | --- |
| 30 min | PASS, 1,800,796 ms / 447 cycles | PASS, 1,800,396 ms / 511 | PASS, 1,800,325 ms / 343 |
| 2 h | PASS, 7,200,067 ms / 1,798 cycles | PASS, 7,200,489 ms / 1,956 | PASS, 7,200,396 ms / 1,538 |
| 8 h | NOT_RUN | NOT_RUN | NOT_RUN |

## 2. Runner 要求

建议标签：

```
self-hosted
terminal-soak
<macOS|Linux|Windows>
<arm64|x64>
```

必须满足：

- 交互式桌面可用且不会锁屏；
- 系统不会自动睡眠、休眠或注销；
- 磁盘剩余空间足够构建、应用数据与 8 小时日志；
- Job timeout 覆盖构建 + 480 分钟 workload + 清理；
- 同一时间没有其他高负载任务；
- Runner 只接受受信任的冻结 commit 或受保护分支。

当前 `gui-soak.yml` 的 `timeout-minutes: 540` 给 480 分钟 workload 留下
60 分钟构建与清理预算。首次使用前必须实测冷构建时间；若超过 60 分钟，
应为该 self-hosted job 提高 timeout，而不是缩短 workload。

## 3. 执行

```bash
gh workflow run gui-soak.yml \
  -f duration_minutes=480 \
  -f platform=self-hosted
```

如果 Runner 使用专用标签，应先在 workflow 中把 `runs-on` 改为标签数组，
并保留 `duration_minutes=480` 与 `self-hosted` 的 fail-closed 约束。

## 4. 计时契约

- 有效 workload 目标：`28,800,000 ms`。
- 计时从应用已就绪、workload 真正开始时计算。
- 构建、依赖安装、启动等待不计入。
- 不允许两个 4 小时或四个 2 小时拼接。
- 不允许用 sleep 凑时间。
- 不允许中途重启应用后仍宣称同一进程连续 8 小时。

`scripts/run-gui-soak.mjs` 会读取 evidence 的
`workloadStartedAt` / `workloadCompletedAt` / `workloadDurationMs`，
不足请求时长即失败。

## 5. 证据

必须包含：

```
processIdentity
elapsedWorkloadMs
phaseResults
completedCycles
effectiveSamples
missingSamples
rssTrend
handlesOrFdTrend
resourceCleanup
terminalResponsiveness
errors
```

资源判断必须区分正常缓存增长、未释放资源、进程重启、采样中断和 Runner 外部负载。
不能只比较首尾 RSS 就宣布没有泄漏。

## 6. 阻塞处理

缺少合格 Runner 时：

1. 保留 `GUI_SOAK_8H = NOT_RUN`；
2. 记录 `BLOCKED_EXTERNAL_LONG_RUNNING_RUNNER`；
3. 不反复派发注定失败的 hosted workflow；
4. 不用 540 分钟 timeout 修改冒充突破 GitHub-hosted 6 小时上限。
