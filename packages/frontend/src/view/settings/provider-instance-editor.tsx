import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { checkEndpoint } from '@/features/ai/model-profile'
import { PROVIDER_PRESETS, presetFor } from '@/features/ai/provider-presets'
import {
  setProviderSecret,
  upsertProviderInstance,
  type ModelDefinitionPublic,
  type ProviderInstancePublic,
} from '@/service/database/provider-core'
import { ProviderInstanceFields } from './provider-instance-fields'
import { ProviderClearKeyDialog } from './provider-clear-key'
import { providerEndpointProblem } from './provider-endpoint'
import { ProviderTestConnection } from './provider-test-connection'
import { ErrorNotice } from './provider-shared'

function blankInstance(): ProviderInstancePublic {
  const preset = PROVIDER_PRESETS[0]
  const now = Date.now()
  return {
    id: `provider-${now}-${Math.random().toString(36).slice(2, 8)}`,
    presetId: preset.id,
    name: '',
    protocol: preset.protocol,
    baseUrl: preset.defaultBaseUrl,
    authMethod: preset.authMethods[0],
    hasCredential: false,
    credentialState: 'none',
    enabled: true,
    allowPlaintextLoopback: false,
    status: 'unconfigured',
    statusDetail: null,
    lastTestedAt: null,
    createdAt: now,
    updatedAt: now,
  }
}

export interface ProviderInstanceEditorProps {
  instance: ProviderInstancePublic | null
  models: ModelDefinitionPublic[]
  onSaved(instanceId: string): Promise<void> | void
  onCancel(): void
}

export function ProviderInstanceEditor({
  instance,
  models,
  onSaved,
  onCancel,
}: ProviderInstanceEditorProps) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<ProviderInstancePublic>(
    instance ? { ...instance } : blankInstance,
  )
  const [apiKey, setApiKey] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [clearOpen, setClearOpen] = useState(false)
  const preset = presetFor(draft.presetId)
  const keyConfigured = draft.hasCredential

  const update = (patch: Partial<ProviderInstancePublic>) => {
    setDraft(current => ({ ...current, ...patch }))
    setError(null)
  }

  const choosePreset = (presetId: string) => {
    const next = presetFor(presetId)
    const previous = presetFor(draft.presetId)
    const replaceUrl =
      !draft.baseUrl || draft.baseUrl === previous.defaultBaseUrl
    update({
      presetId,
      protocol: next.protocol,
      baseUrl: replaceUrl ? next.defaultBaseUrl : draft.baseUrl,
      authMethod: next.authMethods.includes(draft.authMethod)
        ? draft.authMethod
        : next.authMethods[0],
      name: draft.name.trim() ? draft.name : next.displayName,
    })
  }

  const save = async () => {
    const problem =
      (draft.name.trim()
        ? null
        : t('settings.provider.instance.nameRequired')) ??
      providerEndpointProblem(draft.baseUrl, t)
    if (problem) {
      setError(problem)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const key = apiKey.trim()
      const authMethod = key ? 'api-key' : draft.authMethod
      const next: ProviderInstancePublic = {
        ...draft,
        name: draft.name.trim(),
        authMethod,
        hasCredential: Boolean(key) || draft.hasCredential,
        credentialState:
          key || draft.hasCredential ? 'configured' : 'none',
        allowPlaintextLoopback:
          draft.baseUrl.startsWith('http://') && checkEndpoint(draft.baseUrl).ok,
        status: !draft.enabled
          ? 'disabled'
          : authMethod === 'none' || keyConfigured
            ? 'ready'
            : 'missing-credential',
        statusDetail: null,
        updatedAt: Date.now(),
      }
      await upsertProviderInstance(next)
      if (key) await setProviderSecret(next.id, key)
      setApiKey('')
      await onSaved(next.id)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3 rounded border p-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">
          {instance
            ? t('settings.provider.instance.editTitle')
            : t('settings.provider.instance.newTitle')}
        </p>
        <Badge variant={keyConfigured ? 'secondary' : 'outline'}>
          {keyConfigured
            ? t('settings.provider.configured')
            : t('settings.provider.missing')}
        </Badge>
      </div>

      <ProviderInstanceFields
        draft={draft}
        preset={preset}
        apiKey={apiKey}
        onChange={update}
        onPresetChange={choosePreset}
        onApiKeyChange={setApiKey}
        onClearKey={() => setClearOpen(true)}
      />

      <Separator />
      <ProviderTestConnection instance={instance} models={models} />

      {error ? (
        <ErrorNotice message={error} testId="provider-instance-error" />
      ) : null}
      <ProviderClearKeyDialog
        open={clearOpen}
        instanceId={instance?.id ?? null}
        onOpenChange={setClearOpen}
        onCleared={() => {
          if (!instance) return
          update({
            hasCredential: false,
            credentialState: 'none',
            status:
              draft.authMethod === 'api-key'
                ? 'missing-credential'
                : 'unconfigured',
            statusDetail: null,
          })
          void onSaved(instance.id)
        }}
        onError={setError}
      />
      <div className="flex gap-2">
        <Button size="sm" onClick={() => void save()} disabled={busy}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : null}
          {t('common.save')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={onCancel}
          disabled={busy}
        >
          {t('common.cancel')}
        </Button>
      </div>
    </div>
  )
}
