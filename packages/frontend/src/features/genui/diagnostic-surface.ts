import type { CreateSurfacePayload, JsonObject } from '@zeus-web/genui'
import { BASIC_CATALOG_ID, ZEUS_CATALOG_ID } from '@zeus-web/genui'
import type {
  DiagnosticSnapshot,
  DiagnosticView,
} from '@/features/inspector/diagnostic'
import { formatBytes } from '@/features/inspector/server-inspector'
import { digestLogs, type DiagnosticLogDigest } from './diagnostic-logs'
import type { InspectorFailure, InspectorPhase } from './inspector-owner'
import type { ResourceTarget } from './server-resource'

export interface DiagnosticLabels {
  title: string
  processTitle: string
  logTitle: string
  pid: string
  name: string
  cpu: string
  memory: string
  state: string
  observedAt: string
  source: string
  refresh: string
  loading: string
  refreshing: string
  ready: string
  failure: string
  empty: string
  truncated: string
  notCollected: string
  unique: string
}

export interface DiagnosticCommitMeta {
  readonly correlationId?: string
  readonly snapshotDigest?: string
  readonly revision?: number
}

export function createDiagnosticSurface(
  target: ResourceTarget,
  view: DiagnosticView,
  labels: DiagnosticLabels,
  surfaceId: string,
): CreateSurfacePayload {
  const isProcesses = view === 'processes'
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
          'summary',
          isProcesses ? 'processes' : 'logs',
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
        text: isProcesses ? labels.processTitle : labels.logTitle,
      },
      {
        id: 'host',
        component: 'Text',
        text: { '@path': '/host/label' },
      },
      ...(isProcesses
        ? [
            {
              id: 'processes',
              component: 'Table',
              '@catalogId': ZEUS_CATALOG_ID,
              columns: [
                { field: 'pid', header: labels.pid },
                { field: 'name', header: labels.name },
                { field: 'cpu', header: labels.cpu },
                { field: 'memory', header: labels.memory },
                { field: 'state', header: labels.state },
              ],
              rows: { '@path': '/readings/processes' },
            },
          ]
        : [
            {
              id: 'logs',
              component: 'LogViewer',
              '@catalogId': ZEUS_CATALOG_ID,
              entries: { '@path': '/readings/logs' },
            },
          ]),
      {
        id: 'summary',
        component: 'Text',
        variant: 'caption',
        text: { '@path': '/status/summary' },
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
      readings: isProcesses ? { processes: [] } : { logs: [] },
      status: {
        phase: 'loading',
        text: labels.loading,
        summary: labels.title,
        observedAt: labels.observedAt + ': ' + labels.notCollected,
        source: '',
      },
    },
  }
}

export function projectDiagnosticResult(
  snapshot: DiagnosticSnapshot,
  labels: DiagnosticLabels,
  meta?: DiagnosticCommitMeta,
): { readings: JsonObject; status: JsonObject } {
  const logDigest =
    snapshot.view === 'logs' ? digestLogs(snapshot.logs ?? []) : null
  const readings: JsonObject =
    snapshot.view === 'processes'
      ? {
          processes: (snapshot.processes ?? []).map(row => ({
            id: row.id,
            pid: String(row.pid),
            name: row.name,
            cpu: row.cpuPercent === null ? labels.notCollected : row.cpuPercent.toFixed(1),
            memory: formatBytes(row.memoryBytes),
            state: row.state,
          })),
        }
      : {
          logs: logDigest?.entries ?? [],
        }
  const summary = logDigest
    ? summarizeLogs(logDigest, snapshot, labels)
    : summarizeProcesses(snapshot, labels)
  return {
    readings,
    status: {
      phase: 'ready',
      text: labels.ready,
      summary,
      observedAt: labels.observedAt + ': ' + formatObservedAt(snapshot.observedAt),
      source:
        snapshot.source.length === 0
          ? ''
          : labels.source + ': ' + snapshot.source.join(' · '),
      ...(meta?.correlationId ? { correlationId: meta.correlationId } : {}),
      ...(meta?.snapshotDigest
        ? { snapshotDigest: meta.snapshotDigest }
        : {}),
    },
  }
}

function summarizeLogs(
  digest: DiagnosticLogDigest,
  snapshot: DiagnosticSnapshot,
  labels: DiagnosticLabels,
): string {
  const count = (snapshot.logs ?? []).length
  return [
    count === 0 ? labels.empty : labels.logTitle + ': ' + String(count),
    String(digest.uniqueCount) + ' ' + labels.unique,
    'E ' + String(digest.errorCount),
    'W ' + String(digest.warnCount),
    'I ' + String(digest.infoCount),
    'D ' + String(digest.debugCount),
    snapshot.truncated ? labels.truncated : '',
    snapshot.notes.join(' · '),
  ]
    .filter(Boolean)
    .join(' · ')
}

function summarizeProcesses(
  snapshot: DiagnosticSnapshot,
  labels: DiagnosticLabels,
): string {
  const count = (snapshot.processes ?? []).length
  return [
    count === 0 ? labels.empty : labels.processTitle + ': ' + String(count),
    snapshot.truncated ? labels.truncated : '',
    snapshot.notes.join(' · '),
  ]
    .filter(Boolean)
    .join(' · ')
}

export function projectDiagnosticPhase(
  phase: InspectorPhase,
  lastSuccess: DiagnosticSnapshot | null,
  labels: DiagnosticLabels,
  failure?: InspectorFailure,
): JsonObject {
  if (phase === 'ready') return { phase, text: labels.ready }
  if (phase === 'error') {
    return {
      phase,
      text: failure ? labels.failure : labels.failure,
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
  }
}

export function diagnosticSurfaceId(
  target: ResourceTarget,
  view: DiagnosticView,
): string {
  return 'terminal-diagnostics-' + view + '-' + target.sessionId
}

function formatObservedAt(observedAt: number): string {
  return new Date(observedAt).toLocaleString()
}
