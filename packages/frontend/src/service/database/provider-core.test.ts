import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ModelDefinitionPublic,
  ModelProfileV2Public,
  ProviderInstancePublic,
} from './provider-core'

const mocks = vi.hoisted(() => ({
  executeQuery: vi.fn(),
  select: vi.fn(),
  vaultWrite: vi.fn(),
  vaultRead: vi.fn(),
  vaultRemoveVersion: vi.fn(),
}))

vi.mock('./connection', () => ({
  executeQuery: mocks.executeQuery,
  select: mocks.select,
}))

vi.mock('@/service/vault-secret-provider', () => ({
  vaultSecretProvider: {
    write: mocks.vaultWrite,
    read: mocks.vaultRead,
    removeVersion: mocks.vaultRemoveVersion,
  },
}))

const {
  listProviderInstances,
  upsertProviderInstance,
  deleteProviderInstance,
  listModelCatalog,
  upsertModelDefinition,
  deleteModelDefinition,
  listModelProfilesV2,
  upsertModelProfileV2,
  deleteModelProfileV2,
  setProviderSecret,
  clearProviderSecret,
  listRuntimeProfiles,
} = await import('./provider-core')

const REF = JSON.stringify({ kinds: ['password'], provider: 'vault', version: 3 })
const NEW_REF = JSON.stringify({ kinds: ['password'], provider: 'vault', version: 4 })

function providerRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'inst-1',
    preset_id: 'custom-openai-compatible',
    name: 'Work',
    protocol: 'openai-chat-completions',
    base_url: 'https://api.example.com/v1',
    auth_method: 'api-key',
    credential_ref: REF,
    enabled: 1,
    allow_plaintext_loopback: 0,
    status: 'ready',
    status_detail: null,
    last_tested_at: null,
    created_at: 100,
    updated_at: 200,
    ...overrides,
  }
}

function catalogRow(overrides: Record<string, unknown> = {}) {
  return {
    provider_instance_id: 'inst-1',
    model_id: 'gpt-4o',
    display_name: 'GPT-4o',
    source: 'legacy',
    context_window: null,
    max_output_tokens: null,
    capabilities_json: JSON.stringify({
      textInput: true,
      textOutput: true,
      streaming: true,
      reasoning: false,
      toolCalling: false,
      structuredOutput: false,
      vision: false,
      audio: false,
      embeddings: false,
      maxContextTokens: 128_000,
    }),
    reasoning_efforts_json: '["low","high","bogus"]',
    deprecated_at: null,
    observed_at: 300,
    ...overrides,
  }
}

function profileRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'profile-1',
    name: 'Daily',
    provider_instance_id: 'inst-1',
    model_id: 'gpt-4o',
    reasoning_effort: 'low',
    temperature: 0.2,
    max_output_tokens: 4096,
    timeout_ms: 30_000,
    streaming: 1,
    enabled: 1,
    created_at: 100,
    updated_at: 200,
    ...overrides,
  }
}

function runtimeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'profile-1',
    name: 'Daily',
    model_id: 'gpt-4o',
    catalog_model_id: 'gpt-4o',
    temperature: 0.2,
    max_output_tokens: 4096,
    timeout_ms: 30_000,
    streaming: 1,
    enabled: 1,
    created_at: 100,
    updated_at: 200,
    preset_id: 'custom-openai-compatible',
    base_url: 'https://api.example.com/v1',
    credential_ref: REF,
    ...overrides,
  }
}

function instance(
  overrides: Partial<ProviderInstancePublic> = {},
): ProviderInstancePublic {
  return {
    id: 'inst-1',
    presetId: 'custom-openai-compatible',
    name: 'Work',
    protocol: 'openai-chat-completions' as const,
    baseUrl: 'https://api.example.com/v1',
    authMethod: 'api-key' as const,
    hasCredential: true,
    credentialState: 'configured',
    enabled: true,
    allowPlaintextLoopback: false,
    status: 'ready' as const,
    statusDetail: null,
    lastTestedAt: null,
    createdAt: 100,
    updatedAt: 200,
    ...overrides,
  }
}

function definition(
  overrides: Partial<ModelDefinitionPublic> = {},
): ModelDefinitionPublic {
  return {
    providerInstanceId: 'inst-1',
    modelId: 'gpt-4o',
    displayName: 'GPT-4o',
    source: 'manual' as const,
    contextWindow: 128_000,
    maxOutputTokens: 8192,
    capabilities: {
      textInput: true,
      textOutput: true,
      streaming: true,
      reasoning: false,
      toolCalling: false,
      structuredOutput: false,
      vision: false,
      audio: false,
      embeddings: false,
      maxContextTokens: 128_000,
    },
    reasoningEfforts: ['low', 'high'],
    deprecatedAt: null,
    observedAt: 0,
    ...overrides,
  }
}

function profile(
  overrides: Partial<ModelProfileV2Public> = {},
): ModelProfileV2Public {
  return {
    id: 'profile-1',
    name: 'Daily',
    providerInstanceId: 'inst-1',
    modelId: 'gpt-4o',
    reasoningEffort: 'low' as const,
    temperature: 0.2,
    maxOutputTokens: 4096,
    timeoutMs: 30_000,
    streaming: true,
    enabled: true,
    createdAt: 100,
    updatedAt: 200,
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.executeQuery.mockResolvedValue(undefined)
  mocks.select.mockResolvedValue([])
  const stored = new Map<string, string>()
  mocks.vaultWrite.mockImplementation(
    async (resource: { type: string; id: string }, version: number, kind: string, value: string) => {
      stored.set(`${resource.type}:${resource.id}:${version}:${kind}`, value)
    },
  )
  mocks.vaultRead.mockImplementation(
    async (resource: { type: string; id: string }, version: number, kind: string) =>
      stored.get(`${resource.type}:${resource.id}:${version}:${kind}`),
  )
  mocks.vaultRemoveVersion.mockResolvedValue([])
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('provider instances', () => {
  it('lists instances with camelCase public fields', async () => {
    mocks.select.mockResolvedValueOnce([providerRow()])
    const instances = await listProviderInstances()
    expect(instances[0]).toEqual({
      id: 'inst-1',
      presetId: 'custom-openai-compatible',
      name: 'Work',
      protocol: 'openai-chat-completions',
      baseUrl: 'https://api.example.com/v1',
      authMethod: 'api-key',
      hasCredential: true,
      credentialState: 'configured',
      enabled: true,
      allowPlaintextLoopback: false,
      status: 'ready',
      statusDetail: null,
      lastTestedAt: null,
      createdAt: 100,
      updatedAt: 200,
    })
  })

  it('upserts all public columns with parameters, never a secret', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(500)
    await upsertProviderInstance(instance())

    const [sql, params] = mocks.executeQuery.mock.calls[0] as [string, unknown[]]
    expect(sql).toContain('INSERT INTO ai_provider_instances')
    expect(sql).toContain('ON CONFLICT(id) DO UPDATE SET')
    expect(sql).not.toContain('created_at = excluded.created_at')
    expect(params).toEqual([
      'inst-1',
      'custom-openai-compatible',
      'Work',
      'openai-chat-completions',
      'https://api.example.com/v1',
      'api-key',
      1,
      0,
      'ready',
      null,
      null,
      100,
      500,
    ])
    expect(now).toHaveBeenCalled()
  })

  it('refuses to delete an instance referenced by a v2 profile', async () => {
    mocks.select.mockResolvedValueOnce([{ count: 2 }])
    await expect(deleteProviderInstance('inst-1')).rejects.toThrow(/referenced/i)
    expect(mocks.executeQuery).not.toHaveBeenCalled()
  })

  it('deletes an unreferenced instance', async () => {
    mocks.select.mockResolvedValueOnce([{ count: 0 }])
    await deleteProviderInstance('inst-1')
    expect(mocks.executeQuery).toHaveBeenCalledWith(
      'DELETE FROM ai_provider_instances WHERE id = ?',
      ['inst-1'],
    )
  })
})

describe('model catalog', () => {
  it('parses capabilities and filters unknown reasoning efforts', async () => {
    mocks.select.mockResolvedValueOnce([catalogRow()])
    const definitions = await listModelCatalog('inst-1')
    expect(definitions[0]).toMatchObject({
      providerInstanceId: 'inst-1',
      modelId: 'gpt-4o',
      source: 'legacy',
      observedAt: 300,
    })
    expect(definitions[0].capabilities).toMatchObject({
      textInput: true,
      textOutput: true,
      streaming: true,
      reasoning: false,
      maxContextTokens: 128_000,
    })
    expect(definitions[0].reasoningEfforts).toEqual(['low', 'high'])
  })

  it('falls back to conservative capabilities for a damaged catalog row', async () => {
    mocks.select.mockResolvedValueOnce([
      catalogRow({ capabilities_json: 'not json', reasoning_efforts_json: 'not json' }),
    ])
    const [entry] = await listModelCatalog('inst-1')
    expect(entry.capabilities).toEqual({
      textInput: false,
      textOutput: false,
      streaming: false,
      reasoning: false,
      toolCalling: false,
      structuredOutput: false,
      vision: false,
      audio: false,
      embeddings: false,
      maxContextTokens: null,
    })
    expect(entry.reasoningEfforts).toEqual([])
  })

  it('upserts a definition with serialized capabilities and observedAt fallback', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(700)
    mocks.select.mockResolvedValueOnce([{ id: 'inst-1' }])
    await upsertModelDefinition(definition())

    const [sql, params] = mocks.executeQuery.mock.calls[0] as [string, unknown[]]
    expect(sql).toContain('INSERT INTO ai_model_catalog')
    expect(sql).toContain('ON CONFLICT(provider_instance_id, model_id) DO UPDATE SET')
    expect(params[6]).toBe(JSON.stringify(definition().capabilities))
    expect(params[7]).toBe(JSON.stringify(['low', 'high']))
    expect(params[9]).toBe(700)
    expect(now).toHaveBeenCalled()
  })

  it('refuses to upsert a definition for a missing instance', async () => {
    mocks.select.mockResolvedValueOnce([])
    await expect(upsertModelDefinition(definition())).rejects.toThrow(/does not exist/i)
    expect(mocks.executeQuery).not.toHaveBeenCalled()
  })

  it('deletes a definition by composite key', async () => {
    await deleteModelDefinition('inst-1', 'gpt-4o')
    expect(mocks.executeQuery).toHaveBeenCalledWith(
      'DELETE FROM ai_model_catalog WHERE provider_instance_id = ? AND model_id = ?',
      ['inst-1', 'gpt-4o'],
    )
  })
})

describe('v2 model profiles', () => {
  it('lists profiles with camelCase fields', async () => {
    mocks.select.mockResolvedValueOnce([profileRow()])
    const profiles = await listModelProfilesV2()
    expect(profiles[0]).toEqual({
      id: 'profile-1',
      name: 'Daily',
      providerInstanceId: 'inst-1',
      modelId: 'gpt-4o',
      reasoningEffort: 'low',
      temperature: 0.2,
      maxOutputTokens: 4096,
      timeoutMs: 30_000,
      streaming: true,
      enabled: true,
      createdAt: 100,
      updatedAt: 200,
    })
  })

  it('upserts a profile without copying an endpoint or credential', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(800)
    mocks.select.mockResolvedValueOnce([{ id: 'inst-1' }])
    await upsertModelProfileV2(profile())

    const [sql, params] = mocks.executeQuery.mock.calls[0] as [string, unknown[]]
    expect(sql).toContain('INSERT INTO ai_model_profiles_v2')
    expect(sql).not.toContain('endpoint')
    expect(sql).not.toContain('credential_ref')
    expect(sql).not.toContain('created_at = excluded.created_at')
    expect(params).toEqual([
      'profile-1',
      'Daily',
      'inst-1',
      'gpt-4o',
      'low',
      0.2,
      4096,
      30_000,
      1,
      1,
      100,
      800,
    ])
    expect(now).toHaveBeenCalled()
  })

  it('refuses a profile whose instance is missing', async () => {
    mocks.select.mockResolvedValueOnce([])
    await expect(upsertModelProfileV2(profile())).rejects.toThrow(/does not exist/i)
    expect(mocks.executeQuery).not.toHaveBeenCalled()
  })

  it('deletes a profile by id', async () => {
    await deleteModelProfileV2('profile-1')
    expect(mocks.executeQuery).toHaveBeenCalledWith(
      'DELETE FROM ai_model_profiles_v2 WHERE id = ?',
      ['profile-1'],
    )
  })
})

describe('provider secret boundary', () => {
  it('writes, reads back, points the instance at the reference and returns nothing', async () => {
    mocks.select.mockResolvedValueOnce([providerRow()])
    const result = await setProviderSecret('inst-1', 'sk-secret')

    expect(result).toBeUndefined()
    expect(mocks.vaultWrite).toHaveBeenCalledWith(
      { type: 'model', id: 'inst-1' },
      4,
      'password',
      'sk-secret',
    )
    expect(mocks.vaultRead).toHaveBeenCalledWith(
      { type: 'model', id: 'inst-1' },
      4,
      'password',
    )
    const update = mocks.executeQuery.mock.calls.find(([sql]) =>
      String(sql).includes('UPDATE ai_provider_instances'),
    ) as [string, unknown[]]
    expect(update).toBeDefined()
    expect(update[1][0]).toBe(NEW_REF)
    expect(JSON.stringify(update[1])).not.toContain('sk-secret')
    expect(mocks.vaultRemoveVersion).toHaveBeenCalledWith(
      { type: 'model', id: 'inst-1' },
      3,
      ['password'],
    )
  })

  it('does not update the row when read-back differs', async () => {
    mocks.select.mockResolvedValueOnce([providerRow()])
    mocks.vaultRead.mockResolvedValueOnce('something else')

    await expect(setProviderSecret('inst-1', 'sk-secret')).rejects.toThrow(/read back/i)
    expect(
      mocks.executeQuery.mock.calls.some(([sql]) =>
        String(sql).includes('UPDATE ai_provider_instances'),
      ),
    ).toBe(false)
  })

  it('refuses to write for a missing instance', async () => {
    mocks.select.mockResolvedValueOnce([])
    await expect(setProviderSecret('missing', 'sk-secret')).rejects.toThrow(/does not exist/i)
    expect(mocks.vaultWrite).not.toHaveBeenCalled()
  })

  it('clears the stored reference and removes the old generation', async () => {
    mocks.select.mockResolvedValueOnce([
      { credential_ref: REF, auth_method: 'api-key' },
    ])
    await clearProviderSecret('inst-1')
    const update = mocks.executeQuery.mock.calls.find(([sql]) =>
      String(sql).includes('UPDATE ai_provider_instances'),
    ) as [string, unknown[]]
    expect(update[0]).toContain('credential_ref = NULL')
    expect(update[1][0]).toBe('missing-credential')
    expect(mocks.vaultRemoveVersion).toHaveBeenCalledWith(
      { type: 'model', id: 'inst-1' },
      3,
      ['password'],
    )
  })

  it('exports no function that reads a secret', async () => {
    const module = await import('./provider-core')
    expect('getProviderSecret' in module).toBe(false)
    expect(Object.keys(module).filter(key => /secret/i.test(key))).toEqual([
      'setProviderSecret',
      'clearProviderSecret',
    ])
  })
})

describe('runtime profiles', () => {
  it('joins v2 profile, instance and catalog and maps the provider', async () => {
    mocks.select.mockResolvedValueOnce([
      runtimeRow({ preset_id: 'anthropic-messages' }),
      runtimeRow({ id: 'profile-2', preset_id: 'local-openai-compatible' }),
      runtimeRow({ id: 'profile-3', preset_id: 'custom-openai-compatible' }),
    ])

    const profiles = await listRuntimeProfiles()
    expect(profiles[0]).toMatchObject({
      id: 'profile-1',
      name: 'Daily',
      provider: 'anthropic',
      endpoint: 'https://api.example.com/v1',
      modelId: 'gpt-4o',
      secretRef: REF,
      streaming: true,
    })
    expect(profiles[1].provider).toBe('local')
    expect(profiles[2].provider).toBe('openai-compatible')

    const sql = String(mocks.select.mock.calls[0][0])
    expect(sql).toContain('FROM ai_model_profiles_v2 p')
    expect(sql).toContain('JOIN ai_provider_instances i')
    expect(sql).toContain('LEFT JOIN ai_model_catalog c')
  })

  it('falls back to the legacy table only when v2 has no rows', async () => {
    mocks.select.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        id: 'legacy-1',
        name: 'Legacy local',
        provider: 'local',
        endpoint: 'http://127.0.0.1:11434/v1',
        model_id: 'llama3',
        temperature: null,
        max_output_tokens: 1024,
        timeout_ms: 60_000,
        streaming: 0,
        secret_ref: null,
        enabled: 1,
        created_at: 10,
        updated_at: 20,
      },
    ])

    const profiles = await listRuntimeProfiles()
    expect(profiles[0]).toEqual({
      id: 'legacy-1',
      name: 'Legacy local',
      provider: 'local',
      endpoint: 'http://127.0.0.1:11434/v1',
      modelId: 'llama3',
      temperature: null,
      maxOutputTokens: 1024,
      timeoutMs: 60_000,
      streaming: false,
      secretRef: null,
      reasoningEffort: null,
      enabled: true,
      createdAt: 10,
      updatedAt: 20,
    })
    expect(mocks.select.mock.calls[1][0]).toContain('FROM ai_model_profiles')
  })
})
