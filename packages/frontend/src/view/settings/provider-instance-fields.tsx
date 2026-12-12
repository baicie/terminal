import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  PROVIDER_PRESETS,
  type ProviderPreset,
} from '@/features/ai/provider-presets'
import type {
  AuthMethod,
  ProviderInstancePublic,
} from '@/service/database/provider-core'

const AUTH_KEYS: Record<AuthMethod, string> = {
  none: 'settings.provider.instance.auth.none',
  'api-key': 'settings.provider.instance.auth.api-key',
  'bearer-token': 'settings.provider.instance.auth.bearer-token',
  'oauth-device': 'settings.provider.instance.auth.oauth-device',
}

interface ProviderInstanceFieldsProps {
  draft: ProviderInstancePublic
  preset: ProviderPreset
  apiKey: string
  onChange(patch: Partial<ProviderInstancePublic>): void
  onPresetChange(presetId: string): void
  onApiKeyChange(value: string): void
  onClearKey(): void
}

export function ProviderInstanceFields({
  draft,
  preset,
  apiKey,
  onChange,
  onPresetChange,
  onApiKeyChange,
  onClearKey,
}: ProviderInstanceFieldsProps) {
  const { t } = useTranslation()
  const keyConfigured = draft.hasCredential

  return (
    <>
      <div className="space-y-1">
        <Label htmlFor="provider-instance-name">
          {t('settings.provider.instance.name')}
        </Label>
        <Input
          id="provider-instance-name"
          value={draft.name}
          placeholder={t('settings.provider.instance.namePlaceholder')}
          onChange={event => onChange({ name: event.target.value })}
        />
      </div>

      <div className="space-y-1">
        <p className="text-sm font-medium">
          {t('settings.provider.instance.preset')}
        </p>
        <div className="flex flex-wrap gap-1">
          {PROVIDER_PRESETS.map(candidate => (
            <Button
              key={candidate.id}
              type="button"
              size="sm"
              variant={
                draft.presetId === candidate.id ? 'default' : 'outline'
              }
              onClick={() => onPresetChange(candidate.id)}
            >
              {candidate.displayName}
            </Button>
          ))}
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor="provider-instance-base-url">
          {t('settings.provider.instance.baseUrl')}
        </Label>
        <Input
          id="provider-instance-base-url"
          value={draft.baseUrl}
          placeholder={t('settings.provider.instance.baseUrlPlaceholder')}
          onChange={event => onChange({ baseUrl: event.target.value })}
        />
      </div>

      <div className="space-y-1">
        <p className="text-sm font-medium">
          {t('settings.provider.instance.authMethod')}
        </p>
        <div className="flex flex-wrap gap-1">
          {preset.authMethods.map(method => (
            <Button
              key={method}
              type="button"
              size="sm"
              variant={draft.authMethod === method ? 'default' : 'outline'}
              onClick={() => onChange({ authMethod: method })}
            >
              {t(AUTH_KEYS[method])}
            </Button>
          ))}
        </div>
      </div>

      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Label htmlFor="provider-instance-key">
            {t('settings.provider.instance.apiKey')}
          </Label>
          <Badge variant={keyConfigured ? 'secondary' : 'outline'}>
            {keyConfigured
              ? t('settings.provider.configured')
              : t('settings.provider.missing')}
          </Badge>
          {keyConfigured ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="ml-auto h-6 px-1.5 text-[10px]"
              onClick={onClearKey}
            >
              {t('settings.provider.instance.clearKey')}
            </Button>
          ) : null}
        </div>
        <Input
          id="provider-instance-key"
          type="password"
          autoComplete="off"
          value={apiKey}
          placeholder={t('settings.provider.instance.apiKeyPlaceholder')}
          onChange={event => onApiKeyChange(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          {keyConfigured
            ? t('settings.provider.instance.apiKeyConfiguredHint')
            : t('settings.provider.instance.apiKeyMissingHint')}
        </p>
      </div>

      <div className="flex items-center gap-2">
        <Switch
          id="provider-instance-enabled"
          checked={draft.enabled}
          onCheckedChange={enabled => onChange({ enabled })}
        />
        <Label htmlFor="provider-instance-enabled">
          {t('settings.provider.instance.enabled')}
        </Label>
      </div>
    </>
  )
}
