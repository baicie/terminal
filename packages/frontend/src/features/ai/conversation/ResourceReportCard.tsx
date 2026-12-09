import { useEffect, useRef, useState } from 'react'
import { createGenUiController } from '@zeus-web/genui'
import { defineGenUiElements } from '@zeus-web/genui/wc'
import type { ResourceLabels, ResourceTarget } from '@/features/genui/server-resource'
import {
  createServerResourceSurface,
  projectProbeResult,
} from '@/features/genui/server-resource'
import type { ResourceReading } from './types'

interface ResourceReportCardProps {
  target: ResourceTarget
  reading: ResourceReading
  labels: ResourceLabels
  turnId: number
  title: string
}

export function ResourceReportCard({
  target,
  reading,
  labels,
  turnId,
  title,
}: ResourceReportCardProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [failed, setFailed] = useState(false)
  const surfaceId = `report-${target.sessionId}-${turnId}`

  useEffect(() => {
    defineGenUiElements()
    if (!hostRef.current) return
    const controller = createGenUiController()
    const created = controller.createSurface(
      createServerResourceSurface(target, labels, surfaceId, { readonly: true }),
    )
    if (!created.ok) {
      setFailed(true)
      controller.dispose()
      return
    }
    const mounted = controller.mount(surfaceId, hostRef.current)
    if (!mounted.ok) {
      setFailed(true)
      controller.dispose()
      return
    }
    const projected = projectProbeResult(reading.snapshot, labels, {
      snapshotDigest: reading.digest,
      revision: reading.revision,
      sourceLabel: labels.source + ': live SSH probe',
    })
    const readings = controller.updateData(
      surfaceId,
      '/readings',
      projected.readings,
    )
    const status = controller.updateData(surfaceId, '/status', projected.status)
    if (!readings.ok || !status.ok) setFailed(true)
    return () => {
      mounted.value()
      controller.dispose()
    }
  }, [labels, reading, surfaceId, target])

  return (
    <figure
      className="my-1.5 min-w-0 rounded-md border bg-card px-2.5 py-2"
      data-testid="conversation-report-card"
      data-correlation-id={reading.correlationId}
      data-snapshot-digest={reading.digest}
    >
      <figcaption className="flex flex-wrap items-baseline justify-between gap-1">
        <strong className="text-xs font-medium">{title}</strong>
        <small className="font-mono text-[10px] text-muted-foreground">
          {new Date(reading.observedAt).toLocaleTimeString()}
        </small>
      </figcaption>
      {failed ? (
        <p className="mt-2 text-xs text-muted-foreground">
          {labels.memory}: {reading.memoryPercent ?? labels.notCollected} ·{' '}
          {labels.disk}: {reading.diskPercent ?? labels.notCollected}
        </p>
      ) : (
        <div ref={hostRef} className="my-1" />
      )}
    </figure>
  )
}
