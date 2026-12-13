import { describe, expect, it } from 'vitest'
import {
  capabilitySnapshotFor,
  canUseReasoning,
  reasoningBudgetTokens,
} from './model-capabilities'
import type { ModelDefinitionPublic } from '@/service/database/provider-core'

function model(): ModelDefinitionPublic {
  return {
    providerInstanceId: 'p-1',
    modelId: 'gpt-5',
    displayName: 'GPT-5',
    source: 'manual',
    contextWindow: 128_000,
    maxOutputTokens: 8_192,
    capabilities: {
      textInput: true,
      textOutput: true,
      streaming: true,
      reasoning: true,
      toolCalling: true,
      structuredOutput: false,
      vision: false,
      audio: false,
      embeddings: false,
      maxContextTokens: 128_000,
    },
    reasoningEfforts: ['low', 'high'],
    deprecatedAt: null,
    observedAt: 100,
  }
}

describe('model capability snapshot', () => {
  it('keeps catalog source and only exposes declared reasoning levels', () => {
    const snapshot = capabilitySnapshotFor(null, model())
    expect(snapshot.status).toBe('catalog-known')
    expect(snapshot.source).toBe('user-override')
    expect(snapshot.reasoningLevels).toEqual(['off', 'low', 'high'])
    expect(snapshot.contextWindow).toBe(128_000)
    expect(canUseReasoning(snapshot, 'high')).toBe(true)
    expect(canUseReasoning(snapshot, 'xhigh')).toBe(false)
  })

  it('keeps manual/unknown models on off only', () => {
    const snapshot = capabilitySnapshotFor(null, null)
    expect(snapshot.status).toBe('unknown')
    expect(snapshot.reasoningLevels).toEqual(['off'])
    expect(canUseReasoning(snapshot, 'off')).toBe(true)
    expect(canUseReasoning(snapshot, 'low')).toBe(false)
  })

  it('uses the host reasoning budgets', () => {
    expect(reasoningBudgetTokens('off')).toBe(0)
    expect(reasoningBudgetTokens('medium')).toBe(4_096)
    expect(reasoningBudgetTokens('xhigh')).toBe(16_384)
  })
})
