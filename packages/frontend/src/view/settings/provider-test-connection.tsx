import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { providerStatusKey } from '@/features/ai/provider-status'
import {
  newProviderTestRequestId,
  testProviderConnection,
  type ProviderTestResponse,
} from '@/features/ai/provider-test'
import type {
  ModelDefinitionPublic,
  ProviderInstancePublic,
} from '@/service/database/provider-core'
import { ErrorNotice } from './provider-shared'

type TestState =
  | { phase: 'idle' }
  | { phase: 'testing' }
  | { phase: 'done'; result: ProviderTestResponse }
  | { phase: 'error'; message: string }

export function ProviderTestConnection({
  instance,
  models,
}: {
  instance: ProviderInstancePublic | null
  models: ModelDefinitionPublic[]
}) {
  const { t } = useTranslation()
  const [modelId, setModelId] = useState(models[0]?.modelId ?? '')
  const [state, setState] = useState<TestState>({ phase: 'idle' })

  const test = async () => {
    if (!modelId.trim()) {
      setState({
        phase: 'error',
        message: t('settings.provider.instance.testModelRequired'),
      })
      return
    }
    if (!instance) return
    setState({ phase: 'testing' })
    try {
      const result = await testProviderConnection({
        providerInstanceId: instance.id,
        modelId: modelId.trim(),
        requestId: newProviderTestRequestId(),
      })
      setState({ phase: 'done', result })
    } catch {
      // Invoke errors can embed a provider body; never surface or log it.
      setState({
        phase: 'error',
        message: t('settings.provider.instance.testFailedPublic'),
      })
    }
  }

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">
        {t('settings.provider.instance.testTitle')}
      </p>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <Label htmlFor="provider-instance-test-model">
            {t('settings.provider.instance.testModel')}
          </Label>
          <Input
            id="provider-instance-test-model"
            list="provider-test-models"
            value={modelId}
            placeholder={t('settings.provider.instance.testModelPlaceholder')}
            onChange={event => setModelId(event.target.value)}
          />
          <datalist id="provider-test-models">
            {models.map(model => (
              <option key={model.modelId} value={model.modelId} />
            ))}
          </datalist>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={state.phase === 'testing' || !instance}
          onClick={() => void test()}
        >
          {state.phase === 'testing' ? (
            <Loader2 className="size-4 animate-spin" />
          ) : null}
          {state.phase === 'testing'
            ? t('settings.provider.instance.testing')
            : t('settings.provider.instance.test')}
        </Button>
      </div>
      {!instance ? (
        <p className="text-xs text-muted-foreground">
          {t('settings.provider.instance.testRequiresSave')}
        </p>
      ) : null}
      {state.phase === 'done' ? (
        <div
          className="space-y-1 rounded border p-2 text-xs"
          role="status"
          data-testid="provider-test-status"
        >
          <div className="flex items-center gap-2">
            <Badge
              variant={
                state.result.status === 'reachable'
                  ? 'secondary'
                  : 'destructive'
              }
            >
              {t(providerStatusKey(state.result.status))}
            </Badge>
            <span>
              {t('settings.provider.instance.testLatency', {
                ms: state.result.latencyMs,
              })}
            </span>
          </div>
          {state.result.message ? (
            <p className="text-muted-foreground">{state.result.message}</p>
          ) : null}
        </div>
      ) : null}
      {state.phase === 'error' ? <ErrorNotice message={state.message} /> : null}
      {state.phase === 'idle' && instance?.lastTestedAt ? (
        <p className="text-xs text-muted-foreground">
          {t('settings.provider.instance.testAt', {
            date: new Date(instance.lastTestedAt).toLocaleString(),
          })}
        </p>
      ) : null}
      {state.phase === 'idle' && !instance?.lastTestedAt ? (
        <p className="text-xs text-muted-foreground">
          {t('settings.provider.neverTested')}
        </p>
      ) : null}
    </div>
  )
}
