/**
 * The Inspector's metric table.
 *
 * Split out of `server-inspector-view.tsx` for the size limit. Every value goes through
 * the formatters in `server-inspector.ts`, which render `N/A` for `null` — a missing
 * reading must never appear as zero, because a zero reads as "nothing is wrong".
 */

import { useTranslation } from 'react-i18next'
import {
  formatBytes,
  formatUptime,
  ratioPercent,
  type InspectorMetricKey,
  type ProbeResult,
} from '@/features/inspector/server-inspector'

interface InspectorMetricsProps {
  result: ProbeResult
}

export function InspectorMetrics({ result }: InspectorMetricsProps) {
  const { t } = useTranslation()
  const { metrics } = result
  const memoryPercent = ratioPercent(metrics.memoryUsedBytes, metrics.memoryTotalBytes)

  // Load averages are a triple or nothing; mixing one real number with two `N/A`s
  // would imply the missing ones were measured.
  const load =
    metrics.load1 === null
      ? 'N/A'
      : [metrics.load1, metrics.load5, metrics.load15]
          .map(value => (value === null ? 'N/A' : value.toFixed(2)))
          .join(' / ')

  const missingReason = (key: InspectorMetricKey, value: string) => {
    if (value !== 'N/A') return null
    if (key === 'cpu') return t('inspector.missingCpu')
    if (key === 'memory' && result.platform === 'darwin') {
      return t('inspector.missingMacMemory')
    }
    if (key === 'load' && result.platform === 'windows') {
      return t('inspector.missingWindowsLoad')
    }
    return t('inspector.missingReported')
  }

  return (
    <>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
        <Metric
          metricKey="os"
          label={t('inspector.os')}
          value={metrics.os ?? 'N/A'}
          source={result.metricSources?.os}
          missingReason={missingReason('os', metrics.os ?? 'N/A')}
        />
        <Metric
          metricKey="uptime"
          label={t('inspector.uptime')}
          value={formatUptime(metrics.uptimeSeconds)}
          source={result.metricSources?.uptime}
          missingReason={missingReason('uptime', formatUptime(metrics.uptimeSeconds))}
        />
        <Metric
          metricKey="load"
          label={t('inspector.load')}
          value={load}
          source={result.metricSources?.load}
          missingReason={missingReason('load', load)}
        />
        <Metric
          metricKey="cpu"
          label={t('inspector.cpu')}
          value={metrics.cpuPercent === null ? 'N/A' : `${metrics.cpuPercent}%`}
          source={result.metricSources?.cpu}
          missingReason={missingReason(
            'cpu',
            metrics.cpuPercent === null ? 'N/A' : `${metrics.cpuPercent}%`,
          )}
        />
        <Metric
          metricKey="memory"
          label={t('inspector.memory')}
          value={
            metrics.memoryTotalBytes === null
              ? 'N/A'
              : `${formatBytes(metrics.memoryUsedBytes)} / ${formatBytes(metrics.memoryTotalBytes)}`
          }
          source={result.metricSources?.memory}
          missingReason={missingReason(
            'memory',
            metrics.memoryTotalBytes === null ? 'N/A' : 'measured',
          )}
        />
        <Metric
          metricKey="disk"
          label={t('inspector.disk')}
          value={
            metrics.diskTotalBytes === null
              ? 'N/A'
              : `${formatBytes(metrics.diskUsedBytes)} / ${formatBytes(metrics.diskTotalBytes)}`
          }
          source={result.metricSources?.disk}
          missingReason={missingReason(
            'disk',
            metrics.diskTotalBytes === null ? 'N/A' : 'measured',
          )}
        />
      </dl>

      {memoryPercent !== null && (
        <p className="text-xs text-muted-foreground">
          {t('inspector.memoryUsed', { percent: memoryPercent })}
        </p>
      )}
    </>
  )
}

/**
 * One label/value pair.
 *
 * `data-metric` is what makes "this panel is showing data" checkable at all. Without it
 * the GUI spec's guard (`[data-testid="server-inspector"] [data-metric]`) selected
 * nothing, so an assertion built on it could never fail — the suite was checking a set
 * that was permanently empty and reporting it as a passing check.
 */
function Metric({
  metricKey,
  label,
  value,
  source,
  missingReason,
}: {
  metricKey: InspectorMetricKey
  label: string
  value: string
  source?: string | null
  missingReason: string | null
}) {
  return (
    <>
      <dt className="text-muted-foreground" data-metric={label} data-metric-key={metricKey}>
        {label}
        {source && (
          <span className="block font-mono text-[10px] text-muted-foreground/80">
            {source}
          </span>
        )}
      </dt>
      <dd className="tabular-nums">
        {value}
        {missingReason && (
          <span className="block text-xs font-normal text-muted-foreground">
            {missingReason}
          </span>
        )}
      </dd>
    </>
  )
}
