// The runtime must distinguish "this build has no AI" from "no profile is configured".
// The dock renders those two states differently, so the hook cannot collapse both to
// an empty profile list.

import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  listProfiles: vi.fn(async () => []),
  isAvailable: vi.fn(async () => true),
}))

vi.mock('@/service/database/provider-core', () => ({
  listRuntimeProfiles: mocks.listProfiles,
}))

vi.mock('./ai-ipc', () => ({
  isAvailable: mocks.isAvailable,
  generate: vi.fn(),
  cancelRun: vi.fn(),
}))

import { __resetAiRunnerForTests, useAiRuntime } from './use-ai-runtime'

beforeEach(() => {
  __resetAiRunnerForTests()
  mocks.listProfiles.mockClear()
  mocks.isAvailable.mockReset()
  mocks.isAvailable.mockResolvedValue(true)
})

describe('feature availability', () => {
  it('reports a build without the AI command separately from an empty profile list', async () => {
    mocks.isAvailable.mockResolvedValue(false)
    const { result } = renderHook(() => useAiRuntime())

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.available).toBe(false)
    expect(result.current.profiles).toEqual([])
  })

  it('keeps an unknown availability as null instead of claiming the feature is off', async () => {
    mocks.isAvailable.mockRejectedValue(new Error('backend unavailable'))
    const { result } = renderHook(() => useAiRuntime())

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.available).toBeNull()
  })
})
