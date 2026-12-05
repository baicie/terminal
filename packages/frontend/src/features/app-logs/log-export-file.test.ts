import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  writeLogExport,
  type LogExportFileService,
  type LogExportSession,
} from './log-export-file'

function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

class FakeExportFileService implements LogExportFileService {
  files = new Map<string, string>()
  targetPath = '/tmp/logs.jsonl'
  dialogCancelled = false
  failOnWrite: number | null = null
  failFinish = false
  writeCount = 0
  cancelled: string[] = []
  committed: string[] = []
  private sessions = new Map<string, { path: string; content: string }>()
  private sequence = 0

  async begin(): Promise<LogExportSession | null> {
    if (this.dialogCancelled) return null
    const id = `session-${(this.sequence += 1)}`
    this.sessions.set(id, { path: this.targetPath, content: '' })
    return { id, path: this.targetPath }
  }

  async write(sessionId: string, chunk: string): Promise<number> {
    const session = this.sessions.get(sessionId)
    if (!session) throw new Error('unknown export session')
    if (this.failOnWrite === this.writeCount) {
      this.writeCount += 1
      throw new Error('simulated write failure')
    }
    this.writeCount += 1
    session.content += chunk
    return new TextEncoder().encode(chunk).byteLength
  }

  async finish(sessionId: string): Promise<string> {
    const session = this.sessions.get(sessionId)
    if (!session) throw new Error('unknown export session')
    if (this.failFinish) throw new Error('simulated commit failure')
    this.files.set(session.path, session.content)
    this.sessions.delete(sessionId)
    this.committed.push(session.path)
    return session.path
  }

  async cancel(sessionId: string): Promise<void> {
    this.cancelled.push(sessionId)
    this.sessions.delete(sessionId)
  }
}

describe('L4 — native temporary-file log export', () => {
  it('commits the selected rows through the native session', async () => {
    const service = new FakeExportFileService()
    service.files.set(service.targetPath, 'original')
    const result = await writeLogExport({
      lines: ['{"id":1}', '{"id":2}'],
      fileService: service,
      chunkSize: 1,
      yieldBetweenChunks: async () => undefined,
    })

    expect(result).toMatchObject({
      status: 'saved',
      path: '/tmp/logs.jsonl',
      count: 2,
    })
    expect(service.files.get('/tmp/logs.jsonl')).toBe('{"id":1}\n{"id":2}\n')
    expect(service.cancelled).toEqual([])
    expect(service.committed).toEqual(['/tmp/logs.jsonl'])
  })

  it('does not create a session when the native save dialog is cancelled', async () => {
    const service = new FakeExportFileService()
    service.dialogCancelled = true
    service.files.set(service.targetPath, 'original')

    const result = await writeLogExport({
      lines: ['{"id":1}'],
      fileService: service,
    })

    expect(result).toEqual({ status: 'cancelled', count: 0 })
    expect(service.writeCount).toBe(0)
    expect(service.committed).toEqual([])
    expect(hash(service.files.get(service.targetPath) ?? '')).toBe(
      hash('original'),
    )
  })

  it('cancels between chunks, removes only the session, and keeps the target hash', async () => {
    const service = new FakeExportFileService()
    service.files.set(service.targetPath, 'original')
    const targetHash = hash(service.files.get(service.targetPath) ?? '')
    const controller = new AbortController()

    const result = await writeLogExport({
      lines: ['{"id":1}', '{"id":2}', '{"id":3}'],
      fileService: service,
      signal: controller.signal,
      chunkSize: 1,
      yieldBetweenChunks: async () => controller.abort(),
    })

    expect(result).toEqual({ status: 'cancelled', count: 0 })
    expect(hash(service.files.get(service.targetPath) ?? '')).toBe(targetHash)
    expect(service.cancelled).toEqual(['session-1'])
    expect(service.committed).toEqual([])
  })

  it('cleans the session when a write fails and leaves the target intact', async () => {
    const service = new FakeExportFileService()
    service.files.set(service.targetPath, 'original')
    service.failOnWrite = 1

    await expect(
      writeLogExport({
        lines: ['{"id":1}', '{"id":2}'],
        fileService: service,
        chunkSize: 1,
        yieldBetweenChunks: async () => undefined,
      }),
    ).rejects.toThrow('simulated write failure')

    expect(service.files.get(service.targetPath)).toBe('original')
    expect(service.cancelled).toEqual(['session-1'])
  })

  it('cleans the session when commit fails', async () => {
    const service = new FakeExportFileService()
    service.files.set(service.targetPath, 'original')
    service.failFinish = true

    await expect(
      writeLogExport({
        lines: ['{"id":1}'],
        fileService: service,
        yieldBetweenChunks: async () => undefined,
      }),
    ).rejects.toThrow('simulated commit failure')

    expect(service.files.get(service.targetPath)).toBe('original')
    expect(service.cancelled).toEqual(['session-1'])
  })

  it('reports progress and checks every chunk', async () => {
    const service = new FakeExportFileService()
    const progress: number[] = []
    const result = await writeLogExport({
      lines: ['1', '2', '3', '4', '5'],
      fileService: service,
      chunkSize: 2,
      onProgress: written => progress.push(written),
      yieldBetweenChunks: async () => undefined,
    })

    expect(result.status).toBe('saved')
    expect(progress).toEqual([2, 4, 5])
    expect(service.writeCount).toBe(3)
  })
})
