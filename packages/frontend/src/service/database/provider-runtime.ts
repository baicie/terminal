/**
 * The runtime projection of Provider Core profiles.
 *
 * The AI runner still consumes the legacy `ModelProfilePublic` shape. This module
 * joins the v2 profile, its instance and its catalog row, and falls back to the
 * legacy table only when v2 has no rows at all.
 */
import type { AiProvider, ModelProfilePublic } from '@/features/ai/model-profile'
import { select } from './connection'

interface RuntimeRow {
  id: string
  name: string
  model_id: string
  catalog_model_id: string | null
  temperature: number | null
  max_output_tokens: number
  timeout_ms: number
  streaming: number
  enabled: number
  reasoning_effort: string | null
  created_at: number
  updated_at: number
  preset_id: string
  base_url: string
  credential_ref: string | null
}

interface LegacyRuntimeRow {
  id: string
  name: string
  provider: string
  endpoint: string
  model_id: string
  temperature: number | null
  max_output_tokens: number
  timeout_ms: number
  streaming: number
  secret_ref: string | null
  enabled: number
  created_at: number
  updated_at: number
}

function providerFromPreset(presetId: string): AiProvider {
  if (presetId.startsWith('anthropic')) return 'anthropic'
  if (presetId.startsWith('local')) return 'local'
  return 'openai-compatible'
}

function toRuntimeProfile(row: RuntimeRow): ModelProfilePublic {
  return {
    id: row.id,
    name: row.name,
    provider: providerFromPreset(row.preset_id),
    endpoint: row.base_url,
    modelId: row.catalog_model_id ?? row.model_id,
    temperature: row.temperature,
    maxOutputTokens: row.max_output_tokens,
    timeoutMs: row.timeout_ms,
    streaming: row.streaming === 1,
    secretRef: row.credential_ref,
    reasoningEffort: row.reasoning_effort as ModelProfilePublic['reasoningEffort'],
    enabled: row.enabled === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/** Runtime shape; falls back to the legacy table only when v2 has no rows. */
export async function listRuntimeProfiles(): Promise<ModelProfilePublic[]> {
  const rows = await select<RuntimeRow>(
    `SELECT p.id, p.name, p.model_id, c.model_id AS catalog_model_id, p.temperature,
       p.max_output_tokens, p.timeout_ms, p.streaming, p.enabled,
       p.reasoning_effort, p.created_at,
       p.updated_at, i.preset_id, i.base_url, i.credential_ref
     FROM ai_model_profiles_v2 p
     JOIN ai_provider_instances i ON i.id = p.provider_instance_id
     LEFT JOIN ai_model_catalog c ON c.provider_instance_id = p.provider_instance_id
       AND c.model_id = p.model_id
     ORDER BY p.created_at ASC`,
  )
  if (rows.length > 0) return rows.map(toRuntimeProfile)
  const legacy = await select<LegacyRuntimeRow>(
    'SELECT * FROM ai_model_profiles ORDER BY created_at ASC',
  )
  return legacy.map(row => ({
    id: row.id,
    name: row.name,
    provider:
      row.provider === 'anthropic' || row.provider === 'local'
        ? row.provider
        : 'openai-compatible',
    endpoint: row.endpoint,
    modelId: row.model_id,
    temperature: row.temperature,
    maxOutputTokens: row.max_output_tokens,
    timeoutMs: row.timeout_ms,
    streaming: row.streaming === 1,
    secretRef: row.secret_ref,
    reasoningEffort: null,
    enabled: row.enabled === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }))
}
