/**
 * The Server Inspector panel.
 *
 * Read-only facts about the host the user is connected to, with the time they
 * were collected. Nothing here polls: the only thing that starts a probe is the
 * Refresh button, and unmounting cancels whatever is in flight.
 *
 * Each refresh owns a request id. A result is accepted only if its generation,
 * host and backend session all match the panel's current target. That is what
 * keeps machine A's reading from appearing under machine B's name.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { isStale, type ProbeResult } from '@/features/inspector/server-inspector'
import {
  runInspectorProbe,
  type InspectorExec,
  type InspectorOutcome,
} from '@/features/inspector/inspector-probe'
import {
  ServerInspectorBody,
  type InspectorError,
} from './server-inspector-body'

interface ServerInspectorProps {
  hostId: string | null
  sessionId: string | null
  /** The typed exec bridge. Injected so the panel has no Tauri dependency. */
  exec: InspectorExec
  onClose: () => void
  /**
   * The probe itself, injectable so a test can produce a reading without a
   * server. It is separate from `exec` because the two answer different
   * questions: `exec` is the transport, this is the policy.
   */
  probe?: (
    exec: InspectorExec,
    options: { hostId: string; sessionId: string; requestId: string },
  ) => Promise<InspectorOutcome>
}

let requestSequence = 0

function createRequestId(): string {
  requestSequence += 1
  return `inspector-${Date.now()}-${requestSequence}`
}

export function ServerInspector({
  hostId,
  sessionId,
  exec,
  onClose,
  probe = runInspectorProbe,
}: ServerInspectorProps) {
  const { t } = useTranslation()
  const [result, setResult] = useState<ProbeResult | null>(null)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<InspectorError | null>(null)
  const [now, setNow] = useState(() => Date.now())

  // Bumped on every refresh, host/session change and unmount. A late outcome
  // can then tell that it no longer belongs to the panel.
  const generationRef = useRef(0)
  const requestIdRef = useRef<string | null>(null)
  const inFlightRef = useRef(false)

  const cancelActive = useCallback(() => {
    const requestId = requestIdRef.current
    requestIdRef.current = null
    inFlightRef.current = false
    if (requestId) void exec.cancel?.(requestId)
  }, [exec])

  useEffect(() => {
    return () => {
      generationRef.current += 1
      cancelActive()
    }
  }, [cancelActive])

  useEffect(() => {
    generationRef.current += 1
    cancelActive()
    setResult(null)
    setError(null)
    setRunning(false)
  }, [hostId, sessionId, cancelActive])

  const refresh = useCallback(async () => {
    if (!hostId || !sessionId || inFlightRef.current) return

    const requestId = createRequestId()
    requestIdRef.current = requestId
    inFlightRef.current = true
    generationRef.current += 1
    const generation = generationRef.current
    setRunning(true)
    setError(null)

    const outcome = await probe(exec, { hostId, sessionId, requestId })

    if (
      generation !== generationRef.current ||
      requestIdRef.current !== requestId
    ) {
      return
    }

    requestIdRef.current = null
    inFlightRef.current = false
    setRunning(false)

    if (outcome.ok) {
      // The reading names its target. A mismatch means the caller wired the
      // wrong value, which would show one machine's facts under another's name.
      if (
        outcome.result.hostId !== hostId ||
        outcome.result.sessionId !== sessionId
      ) {
        return
      }
      setResult(outcome.result)
    } else {
      // Keep the last successful reading visible. A transient refresh failure
      // must not erase facts the user was just looking at; its timestamp and
      // TTL still govern whether it may be read as current.
      setError({ reason: outcome.reason, message: outcome.message })
    }
  }, [exec, hostId, sessionId, probe])

  const stale = result ? isStale(result, now) : false

  // The TTL is a rendering concern. Tick once a second while a reading is
  // shown, and pause while the window is hidden: a hidden panel should not keep
  // waking up just to re-render a badge.
  useEffect(() => {
    if (!result) return
    let timer: ReturnType<typeof setInterval> | null = null
    const tick = () => setNow(Date.now())
    const start = () => {
      if (timer !== null) return
      tick()
      timer = setInterval(tick, 1_000)
    }
    const stop = () => {
      if (timer === null) return
      clearInterval(timer)
      timer = null
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') stop()
      else start()
    }
    start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [result])

  return (
    <div className="flex h-full flex-col" data-testid="server-inspector">
      <div className="flex items-center justify-between border-b px-3 py-2">
        <h2 className="text-sm font-medium">{t('inspector.title')}</h2>
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant="outline"
            onClick={() => void refresh()}
            disabled={running || !sessionId || !hostId}
          >
            {t('common.refresh')}
          </Button>
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('common.close')}
          </Button>
        </div>
      </div>

      <ServerInspectorBody
        hasSession={Boolean(sessionId && hostId)}
        running={running}
        error={error}
        result={result}
        stale={stale}
      />
    </div>
  )
}
