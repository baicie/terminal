import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/locales/en'
import type { ProviderInstancePublic } from '@/service/database/provider-core'
import { ProviderSettings } from './provider-settings'

const mocks = vi.hoisted(() => ({
  listProviderInstances: vi.fn(),
  listModelCatalog: vi.fn(),
  listModelProfilesV2: vi.fn(),
  deleteProviderInstance: vi.fn(),
  upsertProviderInstance: vi.fn(),
  upsertModelDefinition: vi.fn(),
  deleteModelDefinition: vi.fn(),
  upsertModelProfileV2: vi.fn(),
  deleteModelProfileV2: vi.fn(),
  setProviderSecret: vi.fn(),
  clearProviderSecret: vi.fn(),
}))

vi.mock('@/service/database/provider-core', () => ({
  REASONING_EFFORTS: ['minimal', 'low', 'medium', 'high', 'xhigh'],
  ...mocks,
}))

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
}))

function instance(overrides: Partial<ProviderInstancePublic> = {}) {
  return {
    id: 'p-1',
    presetId: 'openai',
    name: 'Work OpenAI',
    protocol: 'openai-chat-completions',
    baseUrl: 'https://api.openai.com/v1',
    authMethod: 'api-key',
    hasCredential: true,
    credentialState: 'configured',
    enabled: true,
    allowPlaintextLoopback: false,
    status: 'ready',
    statusDetail: null,
    lastTestedAt: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  } satisfies ProviderInstancePublic
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listProviderInstances.mockResolvedValue([])
  mocks.listModelCatalog.mockResolvedValue([])
  mocks.listModelProfilesV2.mockResolvedValue([])
  mocks.deleteProviderInstance.mockResolvedValue(undefined)
})

describe('provider settings states', () => {
  it('shows all three empty sections when nothing is configured', async () => {
    const onChanged = vi.fn()
    render(<ProviderSettings onChanged={onChanged} />)

    expect(
      await screen.findByText(en['settings.provider.instancesEmpty']),
    ).toBeTruthy()
    expect(
      screen.getByText(en['settings.provider.catalogNoInstance']),
    ).toBeTruthy()
    expect(
      screen.getByText(en['settings.provider.profilesNoInstance']),
    ).toBeTruthy()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('shows a load error and recovers on retry', async () => {
    mocks.listProviderInstances
      .mockRejectedValueOnce(new Error('database unavailable'))
      .mockResolvedValueOnce([])

    render(<ProviderSettings onChanged={vi.fn()} />)

    expect(await screen.findByText('database unavailable')).toBeTruthy()
    fireEvent.click(
      screen.getByRole('button', { name: en['common.retry'] }),
    )
    expect(
      await screen.findByText(en['settings.provider.instancesEmpty']),
    ).toBeTruthy()
    expect(mocks.listProviderInstances).toHaveBeenCalledTimes(2)
  })

  it('shows the localized error when a referenced instance cannot be deleted', async () => {
    mocks.listProviderInstances.mockResolvedValue([instance()])
    mocks.deleteProviderInstance.mockRejectedValue(
      new Error(
        'That provider instance is still referenced by a model profile.',
      ),
    )

    render(<ProviderSettings onChanged={vi.fn()} />)

    await screen.findByText('Work OpenAI')
    fireEvent.click(screen.getByRole('button', { name: en['common.delete'] }))

    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(
      within(dialog).getByRole('button', { name: en['common.delete'] }),
    )

    await waitFor(() =>
      expect(mocks.deleteProviderInstance).toHaveBeenCalledWith('p-1'),
    )
    expect(
      await screen.findByText(en['settings.provider.instance.deleteInUse']),
    ).toBeTruthy()
  })
})
