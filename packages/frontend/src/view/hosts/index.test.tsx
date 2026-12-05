import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/locales/en'
import { useHostStore } from '@/store/host'
import HostsView from './index'
import type { Host } from '@/types'

const mocks = vi.hoisted(() => ({
  loadHosts: vi.fn(),
  loadGroups: vi.fn(),
}))

beforeEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  })
  mocks.loadGroups.mockResolvedValue(undefined)
  useHostStore.setState({
    loadHosts: mocks.loadHosts as never,
    loadGroups: mocks.loadGroups as never,
    hosts: [],
  })
})

describe('hosts view failure state', () => {
  it('shows the load error and retries instead of reporting an empty list', async () => {
    mocks.loadHosts.mockRejectedValueOnce(new Error('database is locked'))
    render(
      <MemoryRouter>
        <HostsView />
      </MemoryRouter>,
    )

    expect(await screen.findByText(en['hosts.loadFailed'])).toBeTruthy()
    expect(screen.getByText('database is locked')).toBeTruthy()

    mocks.loadHosts.mockResolvedValueOnce([])
    fireEvent.click(screen.getByRole('button', { name: en['common.retry'] }))

    await waitFor(() => expect(mocks.loadHosts).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(screen.queryByText(en['hosts.loadFailed'])).toBeNull(),
    )
  })
})

describe('hosts view bulk selection', () => {
  it('selects by host id and exposes the bulk action bar', async () => {
    const host = (id: string, name: string): Host => ({
      id,
      name,
      hostname: `${id}.example.test`,
      port: 22,
      username: 'deploy',
      authType: 'password',
      isFavorite: false,
      tags: [],
      portForwards: [],
      createdAt: 1,
      updatedAt: 2,
    })
    const hosts = [host('id-1', 'web'), host('id-2', 'web')]
    mocks.loadHosts.mockResolvedValueOnce(hosts)
    useHostStore.setState({
      hosts,
      groups: [],
      loadHosts: mocks.loadHosts as never,
      loadGroups: mocks.loadGroups as never,
    })

    render(
      <MemoryRouter>
        <HostsView />
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByTestId('hosts-toggle-selection'))
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Select web' })[0])

    expect(screen.getByTestId('host-bulk-actions')).toBeTruthy()
    expect(screen.getByText('1 selected')).toBeTruthy()
  })
})
