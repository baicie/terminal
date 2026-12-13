import {
  REASONING_EFFORTS,
  type ModelCapabilities,
  type ModelDefinitionPublic,
  type ProviderInstancePublic,
  type ReasoningLevel,
} from '@/service/database/provider-core'

export type CapabilitySupport = 'supported' | 'unsupported' | 'unknown'

export interface CapabilitySnapshot {
  status: 'unknown' | 'catalog-known'
  source: 'preset' | 'catalog' | 'model-probe' | 'user-override' | 'unknown'
  observedAt: number | null
  capabilities: ModelCapabilities
  reasoningLevels: readonly ReasoningLevel[]
  contextWindow: number | null
  maxOutputTokens: number | null
}

export const REASONING_LEVELS: readonly ReasoningLevel[] = [
  'off',
  ...REASONING_EFFORTS,
]

const REASONING_BUDGET: Record<ReasoningLevel, number> = {
  off: 0,
  minimal: 1_024,
  low: 2_048,
  medium: 4_096,
  high: 8_192,
  xhigh: 16_384,
}

const UNKNOWN_CAPABILITIES: ModelCapabilities = {
  textInput: true,
  textOutput: true,
  streaming: false,
  reasoning: false,
  toolCalling: false,
  structuredOutput: false,
  vision: false,
  audio: false,
  embeddings: false,
  maxContextTokens: null,
}

/**
 * Derive the public capability snapshot from the local catalog.
 *
 * The catalog is still not a claim that the provider is reachable. `status` says
 * only how the copy was obtained; a later model probe or successful request can
 * strengthen it without mutating this static snapshot.
 */
export function capabilitySnapshotFor(
  _instance: ProviderInstancePublic | null,
  model: ModelDefinitionPublic | null,
): CapabilitySnapshot {
  if (!model) {
    return {
      status: 'unknown',
      source: 'unknown',
      observedAt: null,
      capabilities: UNKNOWN_CAPABILITIES,
      reasoningLevels: ['off'],
      contextWindow: null,
      maxOutputTokens: null,
    }
  }
  return {
    status: 'catalog-known',
    source: model.source === 'manual' ? 'user-override' : 'catalog',
    observedAt: model.observedAt,
    capabilities: model.capabilities,
    reasoningLevels: model.capabilities.reasoning
      ? ['off', ...model.reasoningEfforts]
      : ['off'],
    contextWindow: model.contextWindow,
    maxOutputTokens: model.maxOutputTokens,
  }
}

export function reasoningBudgetTokens(level: ReasoningLevel): number {
  return REASONING_BUDGET[level]
}

export function canUseReasoning(
  snapshot: CapabilitySnapshot,
  level: ReasoningLevel,
): boolean {
  if (level === 'off') return true
  return snapshot.reasoningLevels.includes(level)
}

/** Human-readable capability labels for the compact settings summary. */
export function capabilityLabels(snapshot: CapabilitySnapshot): string[] {
  const labels: string[] = []
  if (snapshot.capabilities.streaming) labels.push('streaming')
  if (snapshot.capabilities.toolCalling) labels.push('tools')
  if (snapshot.capabilities.structuredOutput) labels.push('structured')
  if (snapshot.capabilities.vision) labels.push('vision')
  if (snapshot.capabilities.reasoning) labels.push('reasoning')
  return labels
}
