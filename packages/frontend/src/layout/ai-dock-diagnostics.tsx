import { lazy, Suspense } from 'react'

const ServerDiagnosticsPanel = lazy(() =>
  import('@/features/genui/ServerDiagnosticsPanel').then(module => ({
    default: module.ServerDiagnosticsPanel,
  })),
)

export interface AiDockDiagnosticsProps {
  hostId: string | null
  sshSessionId: string | null
  hostLabel: string | null
  readActive?: () => { hostId: string; sessionId: string } | null
}

/** Local process/log diagnostics stay outside the model path. */
export function AiDockDiagnostics(props: AiDockDiagnosticsProps) {
  return (
    <Suspense fallback={null}>
      <ServerDiagnosticsPanel
        hostId={props.hostId}
        sessionId={props.sshSessionId}
        hostLabel={props.hostLabel}
        readActive={props.readActive}
      />
    </Suspense>
  )
}
