import type { AppSettings } from '@/service/database'
import { useTranslation } from 'react-i18next'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

interface GeneralSettingsProps {
  settings: AppSettings
  onSettingChange: <K extends keyof AppSettings>(
    key: K,
    value: AppSettings[K],
  ) => void
}

export function GeneralSettings({
  settings,
  onSettingChange,
}: GeneralSettingsProps) {
  const { t } = useTranslation()

  return (
    <div className="space-y-6">
      <div className="space-y-4 rounded-lg border bg-card p-4">
        <div>
          <h3 className="text-sm font-medium">{t('settings.language')}</h3>
          <p className="text-xs text-muted-foreground">
            {t('settings.languageDescription')}
          </p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="language">{t('settings.language')}</Label>
          <Select
            value={settings.language}
            onValueChange={(value: string) =>
              onSettingChange('language', value)
            }
          >
            <SelectTrigger id="language">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="en">{t('settings.english')}</SelectItem>
              <SelectItem value="cn">{t('settings.chinese')}</SelectItem>
              <SelectItem value="fr">{t('settings.french')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>
  )
}
