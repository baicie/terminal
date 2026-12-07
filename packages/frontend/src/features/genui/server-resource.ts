import type { CreateSurfacePayload, JsonObject } from '@zeus-web/genui'
import type { InspectorFailure, InspectorPhase } from './inspector-owner'
import type { ProbeResult } from '@/features/inspector/server-inspector'
import { BASIC_CATALOG_ID, ZEUS_CATALOG_ID } from '@zeus-web/genui'
import {
  formatBytes,
  formatUptime,
  ratioPercent,
} from '@/features/inspector/server-inspector'

export interface ResourceTarget {
  hostId: string
  sessionId: string
  hostLabel: string
}

export interface ResourceLabels {
  title: string
  memory: string
  disk: string
  cpu: string
  load1: string
  memoryDetail: string
  diskDetail: string
  uptime: string
  observedAt: string
  source: string
  refresh: string
  loading: string
  refreshing: string
  ready: string
  stale: string
  notCollected: string
  failure: string
}

export interface ResourceCommitMeta {
  readonly correlationId?: string
  readonly snapshotDigest?: string
  readonly revision?: number
  /** Overrides the source label when the result came from a model tool. */
  readonly sourceLabel?: string
}

export function createServerResourceSurface(
  target: ResourceTarget,
  labels: ResourceLabels,
  surfaceId = 'terminal-resource-' + target.sessionId,
): CreateSurfacePayload {
  return {
    surfaceId,
    catalogId: BASIC_CATALOG_ID,
    components: [
      {
        id: 'root',
        component: 'Column',
        children: [
          'heading',
          'host',
          'memory',
          'memory-detail',
          'disk',
          'disk-detail',
          'metrics',
          'uptime',
          'observed',
          'status',
          'source',
          'refresh',
        ],
      },
      {
        id: 'heading',
        component: 'Text',
        variant: 'caption',
        text: labels.title,
      },
      {
        id: 'host',
        component: 'Text',
        text: { '@path': '/host/label' },
      },
      {
        id: 'memory',
        component: 'Metric',
        '@catalogId': ZEUS_CATALOG_ID,
        label: labels.memory,
        unit: '%',
        value: { '@path': '/readings/memoryPercent' },
      },
      {
        id: 'memory-detail',
        component: 'Text',
        variant: 'caption',
        text: { '@path': '/readings/memoryText' },
      },
      {
        id: 'disk',
        component: 'Metric',
        '@catalogId': ZEUS_CATALOG_ID,
        label: labels.disk,
        unit: '%',
        value: { '@path': '/readings/diskPercent' },
      },
      {
        id: 'disk-detail',
        component: 'Text',
        variant: 'caption',
        text: { '@path': '/readings/diskText' },
      },
      {
        id: 'metrics',
        component: 'Row',
        children: ['cpu', 'load'],
      },
      {
        id: 'cpu',
        component: 'Metric',
        '@catalogId': ZEUS_CATALOG_ID,
        label: labels.cpu,
        unit: '%',
        value: { '@path': '/readings/cpuPercent' },
      },
      {
        id: 'load',
        component: 'Metric',
        '@catalogId': ZEUS_CATALOG_ID,
        label: labels.load1,
        value: { '@path': '/readings/load1' },
      },
      {
        id: 'uptime',
        component: 'Text',
        variant: 'caption',
        text: { '@path': '/readings/uptimeText' },
      },
      {
        id: 'observed',
        component: 'Text',
        variant: 'caption',
        text: { '@path': '/status/observedAt' },
      },
      {
        id: 'status',
        component: 'Text',
        variant: 'caption',
        text: { '@path': '/status/text' },
      },
      {
        id: 'source',
        component: 'Text',
        variant: 'caption',
        text: { '@path': '/status/source' },
      },
      {
        id: 'refresh',
        component: 'Button',
        variant: 'primary',
        child: 'refresh-label',
        action: {
          event: {
            name: 'refresh_inspector',
            context: {},
          },
        },
      },
      {
        id: 'refresh-label',
        component: 'Text',
        text: labels.refresh,
      },
    ],
    dataModel: {
      host: {
        id: target.hostId,
        sessionId: target.sessionId,
        label: target.hostLabel,
      },
      readings: {
        memoryPercent: null,
        memoryText: labels.notCollected,
        diskPercent: null,
        diskText: labels.notCollected,
        cpuPercent: null,
        load1: null,
        uptimeText: labels.uptime + ': ' + labels.notCollected,
      },
      status: {
        phase: 'loading',
        text: labels.loading,
        observedAt: labels.observedAt + ': ' + labels.notCollected,
        source: '',
      },
    },
  }
}

export function projectProbeResult(
  result: ProbeResult,
  labels: ResourceLabels,
  meta?: ResourceCommitMeta,
): { readings: JsonObject; status: JsonObject } {
  const memoryPercent = ratioPercent(
    result.metrics.memoryUsedBytes,
    result.metrics.memoryTotalBytes,
  )
  const diskPercent = ratioPercent(
    result.metrics.diskUsedBytes,
    result.metrics.diskTotalBytes,
  )
  return {
    readings: {
      memoryPercent,
      memoryText:
        labels.memoryDetail +
        ': ' +
        formatBytes(result.metrics.memoryUsedBytes) +
        ' / ' +
        formatBytes(result.metrics.memoryTotalBytes),
      diskPercent,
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
  if (phase === 'ready') {
    return { phase, text: labels.ready }
  }
  if (phase === 'error') {
    return {
      phase,
      text: failure ? failureText(failure, labels) : labels.failure,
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
  failure: InspectorFailure,
  labels: ResourceLabels,
): string {
  return labels.failure + ' · ' + failure
}

function formatObservedAt(observedAt: number): string {
  return new Date(observedAt).toLocaleString()
}
