import { describe, expect, it } from 'vitest'
import type { ProbeResult } from '@/features/inspector/server-inspector'
import { buildChatText, exportReport, readingFromLive } from './model'
import type { ConversationTurn, ResourceReading } from './types'

const snapshot: ProbeResult = {
  hostId: 'host-a',
  sessionId: 'session-a',
  platform: 'linux',
  observedAt: 1_796_342_410_000,
  ttlMs: 60_000,
  source: ['uname -s', 'free'],
  samplingWindowMs: null,
  metrics: {
    load1: 1.5,
    load5: 1.2,
    load15: 0.9,
    uptimeSeconds: 90_000,
    memoryUsedBytes: 512,
    memoryTotalBytes: 1024,
    diskUsedBytes: 768,
    diskTotalBytes: 1024,
    cpuPercent: null,
    os: 'Linux',
  },
  notes: [],
}

const turn: ConversationTurn = {
  id: 1,
  runId: 'run-1',
  owner: 'tab-1:session-a',
  question: 'Check memory',
  answer: 'Memory is half full.',
  action: 'chat',
  status: 'done',
  references: [],
}

describe('conversation model', () => {
  it('derives reading values from the accepted snapshot', () => {
    const reading = readingFromLive(
      {
        surfaceId: 'surface',
        owner: {
          hostId: 'host-a',
          tabId: 'tab-1',
          backendSessionId: 'session-a',
          generation: 2,
        },
        target: {
          hostId: 'host-a',
          sessionId: 'session-a',
          hostLabel: 'Host A',
        },
        snapshot,
        identity: {
          owner: {
            hostId: 'host-a',
            tabId: 'tab-1',
            backendSessionId: 'session-a',
            generation: 2,
          },
          requestId: 'run-1',
          correlationId: 'live:run-1',
          surfaceId: 'surface',
          revision: 1,
          snapshotDigest: 'a'.repeat(64),
        },
      },
      'Host A',
    )
    expect(reading.memoryPercent).toBe(50)
    expect(reading.diskPercent).toBe(75)
    expect(reading.freeBytes).toBe(256)
  })

  it('carries history and references into the chat text', () => {
    const prompt = buildChatText(
      'And now?',
      [turn],
      [
        {
          digest: 'a'.repeat(64),
          correlationId: 'live:run-1',
          revision: 1,
          owner: {
            hostId: 'host-a',
            tabId: 'tab-1',
            backendSessionId: 'session-a',
            generation: 2,
          },
          hostLabel: 'Host A',
          snapshot,
          observedAt: snapshot.observedAt,
          source: snapshot.source,
          memoryPercent: 50,
          diskPercent: 75,
          freeBytes: 256,
        },
      ],
      'selected text',
    )
    expect(prompt.question).toBe('And now?')
    expect(prompt.context).toContain('Conversation history:')
    expect(prompt.context).toContain('Memory is half full.')
    expect(prompt.context).toContain('Referenced measurements:')
    expect(prompt.context).toContain('selected text')
    expect(prompt.context).not.toContain('Current question:')
  })

  it('truncates a selection on code point boundaries', () => {
    const prompt = buildChatText('q', [], [], '😀'.repeat(3000))
    expect(prompt.context).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
    expect(
      new TextEncoder().encode(prompt.context ?? '').byteLength,
    ).toBeLessThanOrEqual(4 * 1024 + 32)
  })

  it('exports a report from the frozen snapshot', () => {
    const sample: ResourceReading = {
      digest: 'a'.repeat(64),
      correlationId: 'live:run-1',
      revision: 1,
      owner: {
        hostId: 'host-a',
        tabId: 'tab-1',
        backendSessionId: 'session-a',
        generation: 2,
      },
      hostLabel: 'Host A',
      snapshot,
      observedAt: snapshot.observedAt,
      source: snapshot.source,
      memoryPercent: 50,
      diskPercent: 75,
      freeBytes: 256,
    }
    const report = exportReport(
      { ...turn, sample },
      {
        title: 'Resources',
        memory: 'Memory',
        disk: 'Disk',
        cpu: 'CPU',
        load1: 'Load',
        memoryDetail: 'Memory detail',
        diskDetail: 'Disk detail',
        uptime: 'Uptime',
        observedAt: 'Observed',
        source: 'Source',
        refresh: 'Refresh',
        loading: 'Loading',
        refreshing: 'Refreshing',
        ready: 'Ready',
        stale: 'Stale',
        notCollected: '—',
        failure: 'Failed',
      },
      'Host',
      'Free',
      false,
    )
    expect(report).toContain('Memory is half full.')
    expect(report).toContain('Memory detail: 50%')
    expect(report).toContain('Disk detail: 75%')
    expect(report).toContain('Host: Host A')
  })
})
