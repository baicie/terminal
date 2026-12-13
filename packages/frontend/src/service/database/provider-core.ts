/**
 * Provider Core public data layer: instances, catalog entries and v2 profiles.
 * Public configuration and CredentialRefs live here; secrets never do.
 */
import { modelSecretResource } from '@/features/ai/model-profile'
import { parseCredentialRef, refVersion, serializeCredentialRef } from '@/service/credential-boundary'
import type { CredentialRef } from '@/service/credential-boundary'
import { vaultSecretProvider } from '@/service/vault-secret-provider'
import { executeQuery, select } from './connection'

export type ApiProtocol = 'openai-chat-completions' | 'openai-responses' | 'anthropic-messages' | 'local-http'
export type AuthMethod = 'none' | 'api-key' | 'bearer-token' | 'oauth-device'
export type ModelSource = 'preset' | 'discovery' | 'manual' | 'legacy'
export const REASONING_EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh'] as const
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number]
export type ReasoningLevel = ReasoningEffort | 'off'
export type ProviderStatus = 'unconfigured' | 'ready' | 'missing-credential' | 'damaged-credential-ref' | 'unsupported-protocol' | 'endpoint-refused' | 'testing' | 'reachable' | 'unauthorized' | 'forbidden' | 'rate-limited' | 'offline' | 'disabled'
export type CredentialState = 'none' | 'configured' | 'damaged'

export interface ModelCapabilities {
  textInput: boolean; textOutput: boolean; streaming: boolean; reasoning: boolean
  toolCalling: boolean; structuredOutput: boolean; vision: boolean; audio: boolean
  embeddings: boolean; maxContextTokens: number | null
}

export interface ProviderInstancePublic {
  id: string; presetId: string; name: string; protocol: ApiProtocol
  baseUrl: string; authMethod: AuthMethod
  hasCredential: boolean; credentialState: CredentialState
  enabled: boolean; allowPlaintextLoopback: boolean; status: ProviderStatus
  statusDetail: string | null; lastTestedAt: number | null
  createdAt: number; updatedAt: number
}

export interface ModelDefinitionPublic {
  providerInstanceId: string; modelId: string; displayName: string | null
  source: ModelSource; contextWindow: number | null; maxOutputTokens: number | null
  capabilities: ModelCapabilities; reasoningEfforts: ReasoningEffort[]
  deprecatedAt: number | null; observedAt: number
}

export interface ModelProfileV2Public {
  id: string; name: string; providerInstanceId: string; modelId: string
  reasoningEffort: ReasoningLevel | null; temperature: number | null
  maxOutputTokens: number; timeoutMs: number
  streaming: boolean; enabled: boolean; createdAt: number; updatedAt: number
}

interface ProviderRow {
  id: string; preset_id: string; name: string; protocol: string; base_url: string
  auth_method: string; credential_ref: string | null; enabled: number
  allow_plaintext_loopback: number; status: string; status_detail: string | null
  last_tested_at: number | null; created_at: number; updated_at: number
}
interface CatalogRow {
  provider_instance_id: string; model_id: string; display_name: string | null
  source: string; context_window: number | null; max_output_tokens: number | null
  capabilities_json: string; reasoning_efforts_json: string
  deprecated_at: number | null; observed_at: number
}
interface ProfileV2Row {
  id: string; name: string; provider_instance_id: string; model_id: string
  reasoning_effort: string | null; temperature: number | null
  max_output_tokens: number; timeout_ms: number; streaming: number; enabled: number
  created_at: number; updated_at: number
}

function parseRef(raw: string | null): CredentialRef | null {
  const parsed = parseCredentialRef(raw, 'model')
  return parsed.ok ? parsed.ref : null
}

function toCapabilities(raw: string): ModelCapabilities {
  try {
    const v = JSON.parse(raw) as Partial<ModelCapabilities>
    return {
      textInput: v.textInput === true, textOutput: v.textOutput === true,
      streaming: v.streaming === true, reasoning: v.reasoning === true,
      toolCalling: v.toolCalling === true, structuredOutput: v.structuredOutput === true,
      vision: v.vision === true, audio: v.audio === true, embeddings: v.embeddings === true,
      maxContextTokens: typeof v.maxContextTokens === 'number' ? v.maxContextTokens : null,
    }
  } catch {
    return toCapabilities('{}')
  }
}

function toReasoningEfforts(raw: string): ReasoningEffort[] {
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return []
    return value.filter(
      (item): item is ReasoningEffort =>
        typeof item === 'string' && (REASONING_EFFORTS as readonly string[]).includes(item),
    )
  } catch {
    return []
  }
}

function toProvider(row: ProviderRow): ProviderInstancePublic {
  const parsed = parseCredentialRef(row.credential_ref, 'model')
  const credentialState: CredentialState = parsed.ok
    ? parsed.ref
      ? 'configured'
      : 'none'
    : 'damaged'
  return {
    id: row.id, presetId: row.preset_id, name: row.name, protocol: row.protocol as ApiProtocol,
    baseUrl: row.base_url, authMethod: row.auth_method as AuthMethod,
    hasCredential: credentialState === 'configured', credentialState,
    enabled: row.enabled === 1,
    allowPlaintextLoopback: row.allow_plaintext_loopback === 1,
    status: row.status as ProviderStatus, statusDetail: row.status_detail,
    lastTestedAt: row.last_tested_at, createdAt: row.created_at, updatedAt: row.updated_at,
  }
}

function toDefinition(row: CatalogRow): ModelDefinitionPublic {
  return {
    providerInstanceId: row.provider_instance_id, modelId: row.model_id,
    displayName: row.display_name, source: row.source as ModelSource,
    contextWindow: row.context_window, maxOutputTokens: row.max_output_tokens,
    capabilities: toCapabilities(row.capabilities_json),
    reasoningEfforts: toReasoningEfforts(row.reasoning_efforts_json),
    deprecatedAt: row.deprecated_at, observedAt: row.observed_at,
  }
}

function toProfileV2(row: ProfileV2Row): ModelProfileV2Public {
  return {
    id: row.id, name: row.name, providerInstanceId: row.provider_instance_id,
    modelId: row.model_id, reasoningEffort: row.reasoning_effort as ReasoningLevel | null,
    temperature: row.temperature, maxOutputTokens: row.max_output_tokens,
    timeoutMs: row.timeout_ms, streaming: row.streaming === 1, enabled: row.enabled === 1,
    createdAt: row.created_at, updatedAt: row.updated_at,
  }
}

async function assertInstanceExists(instanceId: string): Promise<void> {
  const rows = await select<{ id: string }>('SELECT id FROM ai_provider_instances WHERE id = ?', [instanceId])
  if (!rows[0]) throw new Error('That provider instance does not exist.')
}

async function upsert(table: string, conflict: string[], values: Record<string, unknown>): Promise<void> {
  const columns = Object.keys(values)
  const assignments = columns.filter(column => !conflict.includes(column) && column !== 'created_at').map(column => `${column} = excluded.${column}`).join(', ')
  const placeholders = columns.map(() => '?').join(', ')
  await executeQuery(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders}) ON CONFLICT(${conflict.join(', ')}) DO UPDATE SET ${assignments}`,
    Object.values(values),
  )
}

export async function listProviderInstances(): Promise<ProviderInstancePublic[]> {
  const rows = await select<ProviderRow>('SELECT * FROM ai_provider_instances ORDER BY created_at ASC')
  return rows.map(toProvider)
}

export async function upsertProviderInstance(instance: ProviderInstancePublic): Promise<void> {
  const now = Date.now()
  await upsert('ai_provider_instances', ['id'], {
    id: instance.id, preset_id: instance.presetId, name: instance.name,
    protocol: instance.protocol, base_url: instance.baseUrl, auth_method: instance.authMethod,
    enabled: instance.enabled ? 1 : 0,
    allow_plaintext_loopback: instance.allowPlaintextLoopback ? 1 : 0,
    status: instance.status, status_detail: instance.statusDetail,
    last_tested_at: instance.lastTestedAt, created_at: instance.createdAt || now, updated_at: now,
  })
}

export async function deleteProviderInstance(instanceId: string): Promise<void> {
  const references = await select<{ count: number }>(
    'SELECT COUNT(*) AS count FROM ai_model_profiles_v2 WHERE provider_instance_id = ?',
    [instanceId],
  )
  if (Number(references[0]?.count ?? 0) > 0) {
    throw new Error('That provider instance is still referenced by a model profile.')
  }
  await executeQuery('DELETE FROM ai_provider_instances WHERE id = ?', [instanceId])
}

export async function listModelCatalog(instanceId: string): Promise<ModelDefinitionPublic[]> {
  const rows = await select<CatalogRow>(
    'SELECT * FROM ai_model_catalog WHERE provider_instance_id = ? ORDER BY model_id ASC',
    [instanceId],
  )
  return rows.map(toDefinition)
}

export async function upsertModelDefinition(definition: ModelDefinitionPublic): Promise<void> {
  await assertInstanceExists(definition.providerInstanceId)
  const now = Date.now()
  await upsert('ai_model_catalog', ['provider_instance_id', 'model_id'], {
    provider_instance_id: definition.providerInstanceId, model_id: definition.modelId,
    display_name: definition.displayName, source: definition.source,
    context_window: definition.contextWindow, max_output_tokens: definition.maxOutputTokens,
    capabilities_json: JSON.stringify(definition.capabilities),
    reasoning_efforts_json: JSON.stringify(definition.reasoningEfforts),
    deprecated_at: definition.deprecatedAt, observed_at: definition.observedAt || now,
  })
}

export async function deleteModelDefinition(instanceId: string, modelId: string): Promise<void> {
  await executeQuery('DELETE FROM ai_model_catalog WHERE provider_instance_id = ? AND model_id = ?', [instanceId, modelId])
}

export async function listModelProfilesV2(): Promise<ModelProfileV2Public[]> {
  const rows = await select<ProfileV2Row>('SELECT * FROM ai_model_profiles_v2 ORDER BY created_at ASC')
  return rows.map(toProfileV2)
}

export async function upsertModelProfileV2(profile: ModelProfileV2Public): Promise<void> {
  await assertInstanceExists(profile.providerInstanceId)
  const now = Date.now()
  await upsert('ai_model_profiles_v2', ['id'], {
    id: profile.id, name: profile.name, provider_instance_id: profile.providerInstanceId,
    model_id: profile.modelId, reasoning_effort: profile.reasoningEffort,
    temperature: profile.temperature, max_output_tokens: profile.maxOutputTokens,
    timeout_ms: profile.timeoutMs, streaming: profile.streaming ? 1 : 0,
    enabled: profile.enabled ? 1 : 0, created_at: profile.createdAt || now, updated_at: now,
  })
}

export async function deleteModelProfileV2(profileId: string): Promise<void> {
  await executeQuery('DELETE FROM ai_model_profiles_v2 WHERE id = ?', [profileId])
}

/** Write, read back, then point the row at the new generation. Returns no secret. */
export async function setProviderSecret(instanceId: string, apiKey: string): Promise<void> {
  const rows = await select<{ credential_ref: string | null }>(
    'SELECT credential_ref FROM ai_provider_instances WHERE id = ?',
    [instanceId],
  )
  if (!rows[0]) throw new Error('That provider instance does not exist.')
  const previous = parseRef(rows[0].credential_ref)
  const version = (previous ? refVersion(previous) : 0) + 1
  const resource = modelSecretResource(instanceId)
  await vaultSecretProvider.write(resource, version, 'password', apiKey)
  const readBack = await vaultSecretProvider.read(resource, version, 'password')
  if (readBack !== apiKey) throw new Error('The key was stored but could not be read back.')
  const ref: CredentialRef = { kinds: ['password'], provider: 'vault', version }
  await executeQuery(
    "UPDATE ai_provider_instances SET credential_ref = ?, auth_method = 'api-key', status = 'ready', updated_at = ? WHERE id = ?",
    [serializeCredentialRef(ref), Date.now(), instanceId],
  )
  if (previous) {
    try {
      await vaultSecretProvider.removeVersion(resource, refVersion(previous), previous.kinds)
    } catch {
      // Best effort: the row already points at the new generation.
    }
  }
}

/** Remove the stored key and clear the row's reference. Never reads the secret. */
export async function clearProviderSecret(instanceId: string): Promise<void> {
  const rows = await select<{
    credential_ref: string | null
    auth_method: string
  }>(
    'SELECT credential_ref, auth_method FROM ai_provider_instances WHERE id = ?',
    [instanceId],
  )
  if (!rows[0]) throw new Error('That provider instance does not exist.')
  const previous = parseRef(rows[0].credential_ref)
  const status =
    rows[0].auth_method === 'api-key' ? 'missing-credential' : 'unconfigured'
  await executeQuery(
    'UPDATE ai_provider_instances SET credential_ref = NULL, status = ?, \
     status_detail = NULL, updated_at = ? WHERE id = ?',
    [status, Date.now(), instanceId],
  )
  if (previous) {
    try {
      await vaultSecretProvider.removeVersion(
        modelSecretResource(instanceId),
        refVersion(previous),
        previous.kinds,
      )
    } catch {
      // The reference is already gone; orphan cleanup is best effort.
    }
  }
}

export { listRuntimeProfiles } from './provider-runtime'
