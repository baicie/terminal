import { invoke } from '@tauri-apps/api/core'
import type { ProviderStatus } from '@/service/database/provider-core'

export interface ProviderTestRequest {
  providerInstanceId: string
  modelId: string
  requestId: string
}

/** Public result of one connection test. The response body is never included. */
export interface ProviderTestResponse {
  status: ProviderStatus
  message: string
  latencyMs: number
  testedAt: number
  modelId?: string
}

let requestSequence = 0

export function newProviderTestRequestId(): string {
  requestSequence += 1
  return `provider-test-${Date.now()}-${requestSequence}`
}

export function testProviderConnection(
  request: ProviderTestRequest,
): Promise<ProviderTestResponse> {
  return invoke<ProviderTestResponse>('ai_provider_test', { request })
}

export interface DiscoveredModel {
  modelId: string
  displayName: string
}

/** User-triggered model discovery. The provider response body never crosses IPC. */
export function discoverModels(
  providerInstanceId: string,
): Promise<DiscoveredModel[]> {
  return invoke<DiscoveredModel[]>('ai_models_discover', {
    request: {
      providerInstanceId,
      requestId: newProviderTestRequestId(),
    },
  })
}
