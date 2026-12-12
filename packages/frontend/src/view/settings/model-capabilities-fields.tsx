import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { reasoningEffortKey } from '@/features/ai/provider-status'
import {
  REASONING_EFFORTS,
  type ModelCapabilities,
  type ReasoningEffort,
} from '@/service/database/provider-core'

const CAPABILITY_FIELDS = [
  {
    key: 'textInput',
    labelKey: 'settings.provider.catalog.capability.textInput',
  },
  {
    key: 'textOutput',
    labelKey: 'settings.provider.catalog.capability.textOutput',
  },
  {
    key: 'streaming',
    labelKey: 'settings.provider.catalog.capability.streaming',
  },
  {
    key: 'reasoning',
    labelKey: 'settings.provider.catalog.capability.reasoning',
  },
  {
    key: 'toolCalling',
    labelKey: 'settings.provider.catalog.capability.toolCalling',
  },
] as const

export function ModelCapabilitiesFields({
  capabilities,
  reasoningEfforts,
  onCapabilitiesChange,
  onReasoningEffortsChange,
}: {
  capabilities: ModelCapabilities
  reasoningEfforts: ReasoningEffort[]
  onCapabilitiesChange(next: ModelCapabilities): void
  onReasoningEffortsChange(next: ReasoningEffort[]): void
}) {
  const { t } = useTranslation()

  const toggleCapability = (
    key: (typeof CAPABILITY_FIELDS)[number]['key'],
    checked: boolean,
  ) => {
    onCapabilitiesChange({ ...capabilities, [key]: checked })
    if (key === 'reasoning' && !checked) onReasoningEffortsChange([])
  }

  const toggleEffort = (effort: ReasoningEffort) => {
    onReasoningEffortsChange(
      reasoningEfforts.includes(effort)
        ? reasoningEfforts.filter(candidate => candidate !== effort)
        : [...reasoningEfforts, effort],
    )
  }

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">
        {t('settings.provider.catalog.capabilities')}
      </p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {CAPABILITY_FIELDS.map(field => (
          <div key={field.key} className="flex items-center gap-2">
            <Switch
              id={`catalog-capability-${field.key}`}
              checked={capabilities[field.key]}
              onCheckedChange={checked =>
                toggleCapability(field.key, checked)
              }
            />
            <Label htmlFor={`catalog-capability-${field.key}`}>
              {t(field.labelKey)}
            </Label>
          </div>
        ))}
      </div>
      {capabilities.reasoning ? (
        <div className="space-y-1">
          <p className="text-xs font-medium">
            {t('settings.provider.catalog.reasoningEfforts')}
          </p>
          <div className="flex flex-wrap gap-1">
            {REASONING_EFFORTS.map(effort => (
              <Button
                key={effort}
                type="button"
                size="sm"
                variant={
                  reasoningEfforts.includes(effort) ? 'default' : 'outline'
                }
                onClick={() => toggleEffort(effort)}
              >
                {t(reasoningEffortKey(effort))}
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {t('settings.provider.catalog.reasoningEffortsHint')}
          </p>
        </div>
      ) : null}
    </div>
  )
}
