import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/locales/en'
import SettingsRoute from './settings-route'

const mocks = vi.hoisted(() => ({
  getAppSettings: vi.fn(),
  saveAppSettings: vi.fn(async () => undefined),
}))

vi.mock('@/service/database', async importOriginal => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    getAppSettings: mocks.getAppSettings,
    saveAppSettings: mocks.saveAppSettings,
  }
})

vi.mock('@/store/app', () => ({
  useAppStore: () => ({ setTheme: vi.fn(), setLanguage: vi.fn() }),
}))

vi.mock('@/features/ai/use-ai-runtime', () => ({
  useAiRuntime: () => ({ profiles: [], reload: vi.fn() }),
}))

const SETTINGS = {
  theme: 'light',
  language: 'en',
  fontSize: 14,
  fontFamily: 'Menlo',
  cursorStyle: 'block',
  cursorBlink: true,
  scrollback: 10000,
  copyOnSelect: false,
  pasteOnMiddleClick: false,
  allowProposedApi: false,
  enabledExtensions: [],
} as never

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getAppSettings.mockResolvedValue(SETTINGS)
})

describe('settings deep links from the command palette', () => {
  it('opens the named tab and focuses the named field', async () => {
    render(
      <MemoryRouter
        initialEntries={['/settings?tab=connection&field=copyOnSelect']}
      >
        <SettingsRoute />
      </MemoryRouter>,
    )

    const input = await screen.findByLabelText(en['settings.copyOnSelect'])
    await waitFor(() => {
      expect(document.activeElement).toBe(input)
    })
    expect(
      screen
        .getByRole('tab', { name: en['settings.connection'] })
        .getAttribute('data-state'),
    ).toBe('active')
  })

  it('keeps the existing default entry on Appearance', async () => {
    render(
      <MemoryRouter initialEntries={['/settings']}>
        <SettingsRoute />
      </MemoryRouter>,
    )

    expect(await screen.findByText(en['settings.theme'])).toBeTruthy()
    expect(
      screen
        .getByRole('tab', { name: en['settings.appearance'] })
        .getAttribute('data-state'),
    ).toBe('active')
  })
})
