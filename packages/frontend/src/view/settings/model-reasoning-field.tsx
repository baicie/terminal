import { useTranslation } from 'react-i18next'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { reasoningBudgetTokens } from '@/features/ai/model-capabilities'
import { reasoningEffortKey } from '@/features/ai/provider-status'
import type { ReasoningLevel } from '@/service/database/provider-core'

export function ModelReasoningField({
  value,
  efforts,
  supportsReasoning,
  mode,
  onChange,
}: {
  value: ReasoningLevel | null
  efforts: readonly ReasoningLevel[]
  supportsReasoning: boolean
  mode: 'catalog' | 'manual'
  onChange(value: ReasoningLevel | null): void
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-1">
      <Label htmlFor="profile-reasoning">
        {t('settings.provider.profile.reasoningEffort')}
      </Label>
      <Select
        value={value ?? '__default__'}
        onValueChange={next =>
          onChange(next === '__default__' ? null : (next as ReasoningLevel))
        }
        disabled={!supportsReasoning}
      >
        <SelectTrigger id="profile-reasoning" className="w-full">
          <SelectValue
            placeholder={t('settings.provider.profile.reasoningDefault')}
          />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__default__">
            {t('settings.provider.profile.reasoningDefault')}
          </SelectItem>
          {efforts.map(effort => (
            <SelectItem key={effort} value={effort}>
              {t(reasoningEffortKey(effort))}
              {effort === 'off' ? '' : ` · ${reasoningBudgetTokens(effort)}`}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">
        {mode === 'manual'
          ? t('settings.provider.profile.reasoningUnknown')
          : supportsReasoning
            ? t('settings.provider.profile.reasoningAvailable')
            : t('settings.provider.profile.reasoningUnsupported')}
      </p>
    </div>
  )
}
