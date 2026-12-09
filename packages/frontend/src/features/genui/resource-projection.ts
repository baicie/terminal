import type { JsonObject } from '@zeus-web/genui'
import type { ProbeResult } from '@/features/inspector/server-inspector'
import { formatBytes, formatUptime, ratioPercent } from '@/features/inspector/server-inspector'
import type { InspectorFailure, InspectorPhase } from './inspector-owner'
import type { ResourceCommitMeta, ResourceLabels } from './server-resource'

export function projectProbeResult(
  result: ProbeResult,
  labels: ResourceLabels,
  meta?: ResourceCommitMeta,
): { readings: JsonObject; status: JsonObject } {
  return {
    readings: {
      memoryPercent: ratioPercent(
        result.metrics.memoryUsedBytes,
        result.metrics.memoryTotalBytes,
      ),
      memoryText:
        labels.memoryDetail +
        ': ' +
        formatBytes(result.metrics.memoryUsedBytes) +
        ' / ' +
        formatBytes(result.metrics.memoryTotalBytes),
      diskPercent: ratioPercent(
        result.metrics.diskUsedBytes,
        result.metrics.diskTotalBytes,
      ),
      diskText:
        labels.diskDetail +
        ': ' +
        formatBytes(result.metrics.diskUsedBytes) +
        ' / ' +
        formatBytes(result.metrics.diskTotalBytes),
      cpuPercent: result.metrics.cpuPercent,
      load1: result.metrics.load1,
      uptimeText:
        labels.uptime + ': ' + formatUptime(result.metrics.uptimeSeconds),
    },
    status: {
      phase: 'ready',
      text: labels.ready,
      observedAt:
        labels.observedAt + ': ' + formatObservedAt(result.observedAt),
      source:
        meta?.sourceLabel ??
        (result.source.length === 0
          ? ''
          : labels.source + ': ' + result.source.join(' · ')),
      ...(meta?.correlationId
        ? { correlationId: meta.correlationId }
        : {}),
      ...(meta?.snapshotDigest
        ? { snapshotDigest: meta.snapshotDigest }
        : {}),
    },
  }
}

export function projectPhase(
  phase: InspectorPhase,
  lastSuccess: ProbeResult | null,
  labels: ResourceLabels,
  failure?: InspectorFailure,
): JsonObject {
  if (phase === 'ready') return { phase, text: labels.ready }
  if (phase === 'error') {
    return {
      phase,
      text: failureText(failure, labels),
      observedAt:
        labels.observedAt +
        ': ' +
        (lastSuccess
          ? formatObservedAt(lastSuccess.observedAt)
          : labels.notCollected),
      source: lastSuccess
        ? labels.source + ': ' + lastSuccess.source.join(' · ')
        : '',
    }
  }
  return {
    phase,
    text: phase === 'loading' ? labels.loading : labels.refreshing,
    observedAt:
      labels.observedAt +
      ': ' +
      (lastSuccess
        ? formatObservedAt(lastSuccess.observedAt)
        : labels.notCollected),
    source: lastSuccess
      ? labels.source + ': ' + lastSuccess.source.join(' · ')
      : '',
  }
}

function failureText(
  failure: InspectorFailure | undefined,
  labels: ResourceLabels,
): string {
  return labels.failure + (failure ? ' · ' + failure : '')
}

function formatObservedAt(observedAt: number): string {
  return new Date(observedAt).toLocaleString()
}
