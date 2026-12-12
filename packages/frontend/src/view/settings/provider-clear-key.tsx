import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { clearProviderSecret } from '@/service/database/provider-core'
import { ConfirmDeleteDialog } from './provider-shared'

interface ProviderClearKeyDialogProps {
  open: boolean
  instanceId: string | null
  onOpenChange(open: boolean): void
  onCleared(): void
  onError(message: string): void
}

/** Confirmation and write boundary for clearing a stored provider key. */
export function ProviderClearKeyDialog({
  open,
  instanceId,
  onOpenChange,
  onCleared,
  onError,
}: ProviderClearKeyDialogProps) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)

  const clear = async () => {
    if (!instanceId || busy) return
    setBusy(true)
    try {
      await clearProviderSecret(instanceId)
      onCleared()
      onOpenChange(false)
    } catch (failure) {
      onOpenChange(false)
      onError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <ConfirmDeleteDialog
      open={open}
      title={t('settings.provider.instance.clearTitle')}
      description={t('settings.provider.instance.clearDescription')}
      confirmLabel={t('settings.provider.instance.clearKey')}
      onOpenChange={onOpenChange}
      onConfirm={() => void clear()}
    />
  )
}
