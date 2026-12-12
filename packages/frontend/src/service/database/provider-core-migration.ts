/**
 * Additive backfill from the legacy `ai_model_profiles` table into the Provider
 * Core tables.
 *
 * Every statement is `INSERT OR IGNORE`: running the migration again cannot
 * duplicate a row, and a failure leaves the legacy table untouched. The legacy
 * profile id is reused as both the instance id and the v2 profile id so the
 * existing Vault namespace (`model:<profileId>:…`) keeps resolving.
 */
import type { SqliteConnection } from './connection-schema-core'

export interface ProviderCoreBackfillStatement {
  sql: string
  params: unknown[]
}

export const LEGACY_MODEL_CAPABILITIES = {
  textInput: true,
  textOutput: true,
  streaming: true,
  reasoning: false,
  toolCalling: false,
  structuredOutput: false,
  vision: false,
  audio: false,
  embeddings: false,
  maxContextTokens: null,
} as const

const LEGACY_CAPABILITIES_JSON = JSON.stringify(LEGACY_MODEL_CAPABILITIES)

const INSTANCE_BACKFILL = `INSERT OR IGNORE INTO ai_provider_instances
  (id, preset_id, name, protocol, base_url, auth_method, credential_ref, enabled,
   allow_plaintext_loopback, status, status_detail, last_tested_at, created_at, updated_at)
  SELECT id,
    CASE provider
      WHEN 'anthropic' THEN 'anthropic-messages'
      WHEN 'local' THEN 'local-openai-compatible'
      ELSE 'custom-openai-compatible'
    END,
    name, 'openai-chat-completions', endpoint,
    CASE WHEN secret_ref IS NOT NULL AND trim(secret_ref) <> ''
      THEN 'api-key' ELSE 'none' END,
    secret_ref, 1, 0,
    CASE
      WHEN provider = 'anthropic' THEN 'unsupported-protocol'
      WHEN secret_ref IS NOT NULL AND trim(secret_ref) <> ''
        THEN 'ready'
      ELSE 'unconfigured'
    END,
    NULL, NULL, created_at, updated_at
  FROM ai_model_profiles`

const CATALOG_BACKFILL = `INSERT OR IGNORE INTO ai_model_catalog
  (provider_instance_id, model_id, display_name, source, context_window,
   max_output_tokens, capabilities_json, reasoning_efforts_json, deprecated_at,
   observed_at)
  SELECT id, model_id, model_id, 'legacy', NULL, NULL, ?, '[]', NULL, ?
  FROM ai_model_profiles`

const PROFILE_BACKFILL = `INSERT OR IGNORE INTO ai_model_profiles_v2
  (id, name, provider_instance_id, model_id, reasoning_effort, temperature,
   max_output_tokens, timeout_ms, streaming, enabled, created_at, updated_at)
  SELECT id, name, id, model_id, NULL, temperature, max_output_tokens, timeout_ms,
    streaming, enabled, created_at, updated_at
  FROM ai_model_profiles`

/**
 * The backfill in execution order: instance first, then catalog, then profile.
 * `now` is passed in so tests can assert the catalog observation time.
 */
export function providerCoreBackfillStatements(
  now: number,
): ProviderCoreBackfillStatement[] {
  return [
    { sql: INSTANCE_BACKFILL, params: [] },
    { sql: CATALOG_BACKFILL, params: [LEGACY_CAPABILITIES_JSON, now] },
    { sql: PROFILE_BACKFILL, params: [] },
  ]
}

/** Run the additive backfill. A failure propagates; nothing is ever deleted. */
export async function backfillProviderCore(
  database: SqliteConnection,
  now = Date.now(),
): Promise<void> {
  for (const statement of providerCoreBackfillStatements(now)) {
    await database.execute(statement.sql, statement.params)
  }
}
