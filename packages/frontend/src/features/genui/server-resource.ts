import type { CreateSurfacePayload } from '@zeus-web/genui'
import { BASIC_CATALOG_ID, ZEUS_CATALOG_ID } from '@zeus-web/genui'

export { projectPhase, projectProbeResult } from './resource-projection'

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

export interface ResourceSurfaceOptions {
  /** Reports show frozen readings and must not offer a refresh action. */
  readonly readonly?: boolean
}

export function createServerResourceSurface(
  target: ResourceTarget,
  labels: ResourceLabels,
  surfaceId = 'terminal-resource-' + target.sessionId,
  options: ResourceSurfaceOptions = {},
): CreateSurfacePayload {
  const showRefresh = options.readonly !== true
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
          ...(showRefresh ? ['refresh'] : []),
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
      ...(showRefresh
        ? [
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
          ]
        : []),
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
