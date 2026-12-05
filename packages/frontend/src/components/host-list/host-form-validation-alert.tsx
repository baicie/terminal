import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from '@/components/ui/alert'

interface HostFormValidationAlertProps {
  field: 'name' | 'hostname' | 'username' | null
}

export function HostFormValidationAlert({
  field,
}: HostFormValidationAlertProps) {
  const { t } = useTranslation()
  useEffect(() => {
    if (!field) return
    document.getElementById(field)?.focus()
  }, [field])
  if (!field) return null
  return (
    <Alert variant="destructive" data-testid="host-form-validation">
      <AlertTitle>{t('hosts.form.checkFields')}</AlertTitle>
      <AlertDescription>{t('hosts.toast.requiredFields')}</AlertDescription>
    </Alert>
  )
}
