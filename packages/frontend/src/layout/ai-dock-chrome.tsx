/** Shared AI Dock chrome: the title bar and the always-visible safety note. */

import { Button } from '@/components/ui/button'
import { useTranslation } from 'react-i18next'

export function AiDockHeader({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="flex items-center justify-between border-b px-3 py-2">
      <h2 className="text-sm font-medium">{t('ai.title')}</h2>
      <Button variant="ghost" size="sm" onClick={onClose}>
        {t('common.close')}
      </Button>
    </div>
  )
}

export function AiDockNotice() {
  const { t } = useTranslation()
  return (
    <p className="border-t px-3 py-2 text-xs text-muted-foreground">
      {/* Stated once, always visible: nothing here runs anything. */}
      {t('ai.neverRuns')}
    </p>
  )
}
