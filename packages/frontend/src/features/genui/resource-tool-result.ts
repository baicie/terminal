import type { ProbeResult } from '@/features/inspector/server-inspector'
import {
  formatBytes,
  formatUptime,
  ratioPercent,
} from '@/features/inspector/server-inspector'

/** Kept bounded so a hostile or broken probe cannot fill the context window. */
export const MAX_TOOL_RESULT_BYTES = 4 * 1024
const TRUNCATION_MARKER = '\n[truncated]'

export function serializeBoundedToolResult(
  result: ProbeResult,
  label: string,
): string {
  const memory = ratioPercent(
    result.metrics.memoryUsedBytes,
    result.metrics.memoryTotalBytes,
  )
  const disk = ratioPercent(
    result.metrics.diskUsedBytes,
    result.metrics.diskTotalBytes,
  )
  const lines = [
    `host: ${label}`,
    `platform: ${result.platform ?? 'unknown'}`,
    `collectedAt: ${new Date(result.observedAt).toISOString()}`,
    `memory: ${
      memory === null
        ? 'unavailable'
        : `${memory}% (${formatBytes(result.metrics.memoryUsedBytes)} / ${formatBytes(
            result.metrics.memoryTotalBytes,
          )})`
    }`,
    `disk: ${
      disk === null
        ? 'unavailable'
        : `${disk}% (${formatBytes(result.metrics.diskUsedBytes)} / ${formatBytes(
            result.metrics.diskTotalBytes,
          )})`
    }`,
    `load: ${
      result.metrics.load1 === null
        ? 'unavailable'
        : [result.metrics.load1, result.metrics.load5, result.metrics.load15]
            .map(value => (value === null ? 'unavailable' : value.toFixed(2)))
            .join(' / ')
    }`,
    `uptime: ${formatUptime(result.metrics.uptimeSeconds)}`,
    `source: ${result.source.join(' | ')}`,
  ]
  let text = lines.join('\n')
  const encoder = new TextEncoder()
  if (encoder.encode(text).length > MAX_TOOL_RESULT_BYTES) {
    const budget =
      MAX_TOOL_RESULT_BYTES - encoder.encode(TRUNCATION_MARKER).length
    let bytes = 0
    let truncated = ''
    for (const char of text) {
      const width = encoder.encode(char).length
      if (bytes + width > budget) break
      truncated += char
      bytes += width
    }
    text = truncated + TRUNCATION_MARKER
  }
  return text
}
