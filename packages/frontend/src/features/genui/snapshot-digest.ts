import type { ProbeResult } from '@/features/inspector/server-inspector'

/** A stable digest over every field the model is allowed to see in the snapshot. */
export async function digestResourceSnapshot(
  snapshot: ProbeResult,
): Promise<string> {
  const bytes = new TextEncoder().encode(stableStringify(snapshot))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest))
    .map(value => value.toString(16).padStart(2, '0'))
    .join('')
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record)
      .sort()
      .map(key => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}
