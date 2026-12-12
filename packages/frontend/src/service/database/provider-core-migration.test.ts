import { describe, expect, it, vi } from 'vitest'
import {
  LEGACY_MODEL_CAPABILITIES,
  backfillProviderCore,
  providerCoreBackfillStatements,
} from './provider-core-migration'

const NOW = 1_700_000_000_000

describe('provider core additive backfill', () => {
  it('runs instance, catalog and v2 profile inserts in dependency order', () => {
    const [instances, catalog, profiles] = providerCoreBackfillStatements(NOW)

    expect(instances.sql).toContain('INSERT OR IGNORE INTO ai_provider_instances')
    expect(catalog.sql).toContain('INSERT OR IGNORE INTO ai_model_catalog')
    expect(profiles.sql).toContain('INSERT OR IGNORE INTO ai_model_profiles_v2')
    expect(instances.params).toEqual([])
    expect(profiles.params).toEqual([])
  })

  it('reuses the legacy profile id as the instance id and maps its preset', () => {
    const [instances] = providerCoreBackfillStatements(NOW)

    expect(instances.sql).toContain('SELECT id,')
    expect(instances.sql).toContain("WHEN 'anthropic' THEN 'anthropic-messages'")
    expect(instances.sql).toContain("WHEN 'local' THEN 'local-openai-compatible'")
    expect(instances.sql).toContain("ELSE 'custom-openai-compatible'")
    expect(instances.sql).toContain("'openai-chat-completions'")
  })

  it('copies endpoint, credential ref, auth and status without touching a secret', () => {
    const [instances] = providerCoreBackfillStatements(NOW)

    expect(instances.sql).toContain('secret_ref, 1, 0')
    expect(instances.sql).toContain("THEN 'api-key' ELSE 'none' END")
    expect(instances.sql).toContain(
      "WHEN provider = 'anthropic' THEN 'unsupported-protocol'",
    )
    expect(instances.sql).toContain("THEN 'ready'")
    expect(instances.sql).toContain('created_at, updated_at')
    expect(instances.sql).not.toMatch(/SELECT[^;]*password/i)
  })

  it('writes one legacy catalog row with the required capability defaults', () => {
    const [, catalog] = providerCoreBackfillStatements(NOW)

    expect(catalog.sql).toContain('INSERT OR IGNORE INTO ai_model_catalog')
    expect(catalog.sql).toContain("'legacy'")
    expect(catalog.sql).toContain("'[]'")
    expect(catalog.params[1]).toBe(NOW)
    expect(JSON.parse(catalog.params[0] as string)).toEqual(
      LEGACY_MODEL_CAPABILITIES,
    )
    expect(LEGACY_MODEL_CAPABILITIES).toMatchObject({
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
    })
  })

  it('copies every v2 profile field from the legacy row', () => {
    const [, , profiles] = providerCoreBackfillStatements(NOW)

    for (const column of [
      'id',
      'name',
      'provider_instance_id',
      'model_id',
      'reasoning_effort',
      'temperature',
      'max_output_tokens',
      'timeout_ms',
      'streaming',
      'enabled',
      'created_at',
      'updated_at',
    ]) {
      expect(profiles.sql).toContain(column)
    }
    expect(profiles.sql).toContain('SELECT id, name, id, model_id')
  })

  it('is idempotent: every statement uses INSERT OR IGNORE and none delete', () => {
    const first = providerCoreBackfillStatements(NOW)
    const second = providerCoreBackfillStatements(NOW)

    expect(second).toEqual(first)
    for (const statement of first) {
      expect(statement.sql.trim()).toMatch(/^INSERT OR IGNORE INTO /)
      expect(statement.sql).not.toMatch(/\b(DELETE|UPDATE|DROP|ALTER)\b/i)
    }
  })

  it('executes the three statements and propagates a failure without cleanup', async () => {
    const execute = vi.fn().mockResolvedValue(undefined)
    await backfillProviderCore({ execute }, NOW)
    expect(execute).toHaveBeenCalledTimes(3)
    expect(execute.mock.calls[1]).toEqual([
      providerCoreBackfillStatements(NOW)[1].sql,
      providerCoreBackfillStatements(NOW)[1].params,
    ])

    const failure = new Error('database is locked')
    const failing = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(failure)
    await expect(backfillProviderCore({ execute: failing }, NOW)).rejects.toBe(failure)
    expect(failing).toHaveBeenCalledTimes(2)
  })
})
