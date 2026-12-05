import type { Host } from '@/types'
import type { HostFormState } from './host-dialog-advanced-fields'
import { HostFormSummary } from './host-form-summary'
import { useHostTestConnection } from './use-host-test-connection'

interface HostDialogTestConnectionProps {
  open: boolean
  form: HostFormState
  host?: Host | null
  hosts: Host[]
}

/**
 * Keeps the host dialog's layout below the source-size limit while preserving
 * one owner for the draft attempt, its HostKey prompt and its cancellation.
 */
export function HostDialogTestConnection({
  open,
  form,
  host,
  hosts,
}: HostDialogTestConnectionProps) {
  const jumpHost = form.jumpHostId
    ? hosts.find(item => item.id === form.jumpHostId)
    : undefined
  const testConnection = useHostTestConnection({
    open,
    form,
    host,
    jumpHost,
  })

  return (
    <HostFormSummary
      form={form}
      host={host}
      jumpHost={jumpHost}
      testConnection={testConnection}
    />
  )
}
