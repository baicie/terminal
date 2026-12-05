import type { InspectorExec } from './inspector-probe'

export interface OwnedInspectorExec {
  readonly exec: InspectorExec
  /** Reset the cancellation gate before a new user-visible probe. */
  begin(): void
  /** Stop only the execs created by this owner. */
  cancel(): Promise<void>
}

/**
 * Give one Inspector panel its own exec identities.
 *
 * The module-level `cancelLast` on the Tauri bridge is shared by every panel
 * and every GenUI card in the WebView. A host switch in one panel must not
 * cancel a newer probe started by another. This owner assigns an id to each
 * call it starts and cancels exactly that id when the transport supports it.
 * `cancelLast` remains a fallback for older transports.
 *
 * `begin()` also closes the race where a cancelled probe has already finished
 * its first command and is about to start the second: after `cancel()`, later
 * exec calls from that probe reject instead of opening a new channel.
 */
export function createOwnedInspectorExec(
  transport: InspectorExec,
  prefix: string,
): OwnedInspectorExec {
  let next = 0
  let current: string | null = null
  let cancelled = false

  const exec: InspectorExec = {
    async exec(sessionId, command, timeoutMs) {
      if (cancelled) throw new Error('Inspector probe was cancelled')
      const id = `${prefix}-${(next += 1)}`
      current = id
      try {
        return await transport.exec(sessionId, command, timeoutMs, { id })
      } finally {
        if (current === id) current = null
      }
    },
  }

  return {
    exec,
    begin() {
      cancelled = false
    },
    async cancel() {
      cancelled = true
      const id = current
      current = null
      if (id !== null && transport.cancel) {
        await transport.cancel(id).catch(() => undefined)
        return
      }
      await transport.cancelLast?.().catch(() => undefined)
    },
  }
}
