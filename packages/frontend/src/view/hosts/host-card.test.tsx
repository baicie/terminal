import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Host } from '@/types'
import i18n from '@/locales'
import { HostCard } from './host-card'

vi.mock('@/components/ui/sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

vi.mock('@/store/host', () => ({
  useHostStore: () => ({ deleteHost: vi.fn() }),
}))

const host = {
  id: 'h-1',
  name: 'web-1',
  hostname: 'web-1.internal',
  port: 22,
  username: 'deploy',
  authType: 'password',
  isFavorite: false,
  tags: [],
  portForwards: [],
  createdAt: 1,
  updatedAt: 2,
} as Host

beforeEach(async () => {
  await i18n.changeLanguage('en')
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
})

describe('W2 — preview is not connect', () => {
  it('opens the read-only preview on a card click', () => {
    const onConnect = vi.fn()
    const onPreview = vi.fn()
    render(
      <HostCard
        host={host}
        variant="grid"
        onConnect={onConnect}
        onEdit={vi.fn()}
        onPreview={onPreview}
      />,
    )

    fireEvent.click(screen.getByText('web-1'))

    expect(onPreview).toHaveBeenCalledWith(host)
    expect(onConnect).not.toHaveBeenCalled()
  })

  it('connects only from the explicit menu action', async () => {
    const onConnect = vi.fn()
    const onPreview = vi.fn()
    const { container } = render(
      <HostCard
        host={host}
        variant="grid"
        onConnect={onConnect}
        onEdit={vi.fn()}
        onPreview={onPreview}
      />,
    )

    const trigger = container.querySelector(
      '[data-testid="host-card-actions-trigger"]',
    )
    fireEvent.pointerDown(trigger as Element, {
      button: 0,
      ctrlKey: false,
      pointerType: 'mouse',
    })
    fireEvent.click(await screen.findByTestId('host-card-connect'))

    expect(onConnect).toHaveBeenCalledWith(host)
    expect(onPreview).not.toHaveBeenCalled()
  })
})

describe('W2 — selection uses host identity', () => {
  it('toggles the selected id instead of connecting', () => {
    const onConnect = vi.fn()
    const onPreview = vi.fn()
    const onToggleSelected = vi.fn()
    render(
      <HostCard
        host={host}
        variant="grid"
        selectionMode
        selected={false}
        onToggleSelected={onToggleSelected}
        onConnect={onConnect}
        onEdit={vi.fn()}
        onPreview={onPreview}
      />,
    )

    fireEvent.click(screen.getByText('web-1'))

    expect(onToggleSelected).toHaveBeenCalledWith(host)
    expect(onPreview).not.toHaveBeenCalled()
    expect(onConnect).not.toHaveBeenCalled()
    expect(screen.getByRole('checkbox', { name: 'Select web-1' })).toBeTruthy()
  })
})
