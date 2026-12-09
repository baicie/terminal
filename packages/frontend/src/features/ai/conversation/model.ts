import type { LiveResourceState } from '@/features/genui/live-resource'
import type { ResourceLabels } from '@/features/genui/server-resource'
import { formatBytes, formatUptime, ratioPercent } from '@/features/inspector/server-inspector'
import type { AiRun } from '../ai-run-state'
import type { ConversationTurn, ResourceReading, TurnPhase } from './types'

const MAX_HISTORY_BYTES = 8 * 1024
const MAX_SELECTION_BYTES = 4 * 1024
const MAX_HISTORY_TURNS = 4
const encoder = new TextEncoder()

export function readingFromLive(
  state: LiveResourceState,
  hostLabel: string,
): ResourceReading {
  const metrics = state.snapshot.metrics
  return {
    digest: state.identity.snapshotDigest,
    correlationId: state.identity.correlationId,
    revision: state.identity.revision,
    owner: { ...state.owner },
    hostLabel,
    snapshot: state.snapshot,
    observedAt: state.snapshot.observedAt,
    source: [...state.snapshot.source],
    memoryPercent: ratioPercent(
      metrics.memoryUsedBytes,
      metrics.memoryTotalBytes,
    ),
    diskPercent: ratioPercent(metrics.diskUsedBytes, metrics.diskTotalBytes),
    freeBytes:
      metrics.diskTotalBytes !== null && metrics.diskUsedBytes !== null
        ? Math.max(0, metrics.diskTotalBytes - metrics.diskUsedBytes)
        : null,
  }
}

export function readingTime(reading: ResourceReading): string {
  return new Date(reading.observedAt).toLocaleTimeString()
}

export function conversationOwnerKey(
  tabId: string | null,
  backendSessionId: string | null,
): string {
  return `${tabId ?? 'no-tab'}:${backendSessionId ?? 'local'}`
}

export function phaseFor(run: AiRun, turn: ConversationTurn): TurnPhase {
  if (run.status === 'completed') return 'done'
  if (run.status === 'cancelled') return 'stopped'
  if (run.status === 'failed') return 'failed'
  if (run.status === 'preparing') return 'requested'
  if (turn.action === 'inspect-server-resource' && !turn.sample) return 'reading'
  return 'writing'
}

export function selectReferences(
  turns: readonly ConversationTurn[],
  question: string,
  quoted: number | null,
  omitRefs: boolean,
): ResourceReading[] {
  if (omitRefs) return []
  const done = turns.filter(
    turn => turn.status === 'done' && turn.sample !== undefined,
  )
  if (quoted !== null) {
    const selected = done.filter(turn => turn.id <= quoted).slice(-1)
    return selected.flatMap(turn => (turn.sample ? [turn.sample] : []))
  }
  if (!/disk|memory|space|last|compare|磁盘|内存|剩余|上次|对比|比较/i.test(question)) {
    return []
  }
  const count = /compare|对比|比较/i.test(question) ? 2 : 1
  return done
    .slice(-count)
    .flatMap(turn => (turn.sample ? [turn.sample] : []))
}

export function buildChatText(
  question: string,
  turns: readonly ConversationTurn[],
  references: readonly ResourceReading[],
  selectedText: string | null,
): string {
  const history = turns
    .filter(turn => turn.status === 'done' && turn.answer.trim().length > 0)
    .slice(-MAX_HISTORY_TURNS)
  const historyLines: string[] = []
  for (const turn of history) {
    historyLines.push(`User: ${turn.question}`, `Assistant: ${turn.answer}`)
  }
  const refLines = references.map(reading =>
    [
      `Sampled at ${new Date(reading.observedAt).toISOString()}`,
      `memory: ${percentText(
        reading.memoryPercent,
        reading.snapshot.metrics.memoryUsedBytes,
        reading.snapshot.metrics.memoryTotalBytes,
      )}`,
      `disk: ${percentText(
        reading.diskPercent,
        reading.snapshot.metrics.diskUsedBytes,
        reading.snapshot.metrics.diskTotalBytes,
      )}`,
      `free (derived): ${reading.freeBytes === null ? 'unavailable' : formatBytes(reading.freeBytes)}`,
      `load: ${loadText(reading)}`,
      `source: ${reading.source.join(' | ')}`,
    ].join('; '),
  )
  let text = [
    historyLines.length > 0 ? 'Conversation history:' : '',
    historyLines.join('\n'),
    refLines.length > 0 ? 'Referenced measurements:' : '',
    refLines.join('\n'),
    selectedText ? 'Selected terminal text:\n' + trimBytes(selectedText, MAX_SELECTION_BYTES) : '',
    'Current question:\n' + question,
  ]
    .filter(Boolean)
    .join('\n\n')
  while (bytes(text) > MAX_HISTORY_BYTES && historyLines.length > 0) {
    const drop = Math.min(2, historyLines.length)
    historyLines.splice(0, drop)
    text = [
      historyLines.length > 0 ? 'Conversation history:' : '',
      historyLines.join('\n'),
      refLines.length > 0 ? 'Referenced measurements:' : '',
      refLines.join('\n'),
      selectedText ? 'Selected terminal text:\n' + trimBytes(selectedText, MAX_SELECTION_BYTES) : '',
      'Current question:\n' + question,
    ]
      .filter(Boolean)
      .join('\n\n')
  }
  return text
}

export function exportReport(
  turn: ConversationTurn,
  labels: ResourceLabels,
  hostLabel: string,
  freeLabel: string,
  markdown: boolean,
): string {
  const reading = turn.sample
  if (!reading || turn.status !== 'done') return turn.answer
  const fields: Array<[string, string]> = [
    [hostLabel, reading.hostLabel],
    [labels.observedAt, new Date(reading.observedAt).toISOString()],
    [
      labels.memoryDetail,
      percentText(
        reading.memoryPercent,
        reading.snapshot.metrics.memoryUsedBytes,
        reading.snapshot.metrics.memoryTotalBytes,
      ),
    ],
    [
      labels.diskDetail,
      percentText(
        reading.diskPercent,
        reading.snapshot.metrics.diskUsedBytes,
        reading.snapshot.metrics.diskTotalBytes,
      ),
    ],
    [freeLabel, reading.freeBytes === null ? labels.notCollected : formatBytes(reading.freeBytes)],
    [labels.uptime, formatUptime(reading.snapshot.metrics.uptimeSeconds)],
    [labels.source, reading.source.join(' · ')],
  ]
  const heading = (markdown ? '## ' : '') + labels.title
  const body = markdown
    ? fields.map(([name, value]) => `- **${name}**: ${value}`)
    : fields.map(([name, value]) => `${name}: ${value}`)
  return [heading, '', turn.answer, '', ...body].join('\n')
}

function percentText(
  value: number | null,
  used: number | null,
  total: number | null,
): string {
  return value === null
    ? 'unavailable'
    : `${value}% (${formatBytes(used)} / ${formatBytes(total)})`
}

function loadText(reading: ResourceReading): string {
  const { load1, load5, load15 } = reading.snapshot.metrics
  return [load1, load5, load15]
    .map(value => (value === null ? 'unavailable' : value.toFixed(2)))
    .join(' / ')
}

function trimBytes(value: string, limit: number): string {
  if (bytes(value) <= limit) return value
  let candidate = value
  while (candidate.length > 0 && bytes(candidate) > limit) {
    candidate = candidate.slice(0, -1)
  }
  return candidate
}

function bytes(value: string): number {
  return encoder.encode(value).byteLength
}
