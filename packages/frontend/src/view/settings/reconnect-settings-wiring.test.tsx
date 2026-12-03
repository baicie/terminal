// DDQ16 — the settings page writes the reconnect keys, and save applies the policy.
//
// ## What the audit found
//
// "产品里没有任何 GUI 控件写 `reconnectBaseDelayMs` / `reconnectMaxAttempts`。这两个键只
// 存在于 TypeScript 类型与启动时的读取路径里。" The first of DDQ16's three steps — GUI
// 修改 — did not exist, so the other two (singleton policy takes effect, survives a
// restart) could not be demonstrated at all.
//
// ## What these tests assert, and what they deliberately do not
//
// They assert the **write** and the **apply on save**: a change reaches `saveAppSettings`
// with the right merge shape, and `applyReconnectSettings` is called with the saved row.
// They do **not** claim the running ladder changed — that is
// `terminal-session-reconnect-mid-ladder-policy.test.ts`, which drives the real manager.
// Splitting them keeps each test able to fail for its own reason.

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/locales/en'
import SettingsView from './index'

const mocks = vi.hoisted(() => ({
  getAppSettings: vi.fn<() => Promise<Record<string, unknown>>>(),
  saveAppSettings: vi.fn<
    (
      settings: Record<string, unknown>,
      options?: { removeKeys?: readonly string[] },
    ) => Promise<void>
  >(async () => undefined),
  applyReconnectSettings: vi.fn<(settings: Record<string, unknown>) => void>(),
}))

vi.mock('@/service/database', async importOriginal => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    getAppSettings: mocks.getAppSettings,
    saveAppSettings: mocks.saveAppSettings,
  }
})

vi.mock('@/service/database/app-settings-reconnect-apply', () => ({
  applyReconnectSettings: mocks.applyReconnectSettings,
}))

vi.mock('@/store/app', () => ({
  useAppStore: () => ({
    setTheme: vi.fn(),
    setLanguage: vi.fn(),
    setConfig: vi.fn(),
  }),
}))

const baseSettings = {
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
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.saveAppSettings.mockResolvedValue(undefined)
})

/**
 * Open the Connection tab, where the reconnect controls live.
 *
 * `mouseDown`, not `click`: Radix's tab trigger activates on `mousedown`, and
 * `fireEvent.click` in jsdom dispatches only the click event — no mousedown precedes it,
 * so the tab never switches. Measured here: with `click` every case failed on
 * `findByTestId('reconnectMaxAttempts')`, and the failure output showed the connection
 * panel never mounted. A real browser sends mousedown → mouseup → click, so this is the
 * harness reporting the difference, not a product defect.
 */
async function openConnectionTab() {
  fireEvent.mouseDown(await screen.findByRole('tab', { name: en['settings.connection'] }))
}

describe('DDQ16 — reconnect settings are editable from the GUI', () => {
  it('shows the shipped default as a placeholder when nothing is stored', async () => {
    mocks.getAppSettings.mockResolvedValue({ ...baseSettings })
    render(<SettingsView />)
    await openConnectionTab()

    const attempts = (await screen.findByTestId('reconnectMaxAttempts')) as HTMLInputElement
    const delay = screen.getByTestId('reconnectBaseDelayMs') as HTMLInputElement
    /*
     * Empty value + placeholder, not a pre-filled "5". Pre-filling would mean the first
     * save of any other setting froze today's default into this profile, which is the
     * one thing the storage contract says must not happen.
     */
    expect(attempts.value).toBe('')
    expect(attempts.placeholder).toBe('5')
    expect(delay.value).toBe('')
    expect(delay.placeholder).toBe('500')
  })

  it('saves the numbers the user typed and applies them to the running policy', async () => {
    mocks.getAppSettings.mockResolvedValue({ ...baseSettings })
    render(<SettingsView />)
    await openConnectionTab()

    fireEvent.change(await screen.findByTestId('reconnectMaxAttempts'), {
      target: { value: '3' },
    })
    fireEvent.change(screen.getByTestId('reconnectBaseDelayMs'), {
      target: { value: '250' },
    })
    fireEvent.click(screen.getByRole('button', { name: en['common.save'] }))

    await waitFor(() => expect(mocks.saveAppSettings).toHaveBeenCalledTimes(1))
    const saved = mocks.saveAppSettings.mock.calls[0][0]
    expect(saved.reconnectMaxAttempts).toBe(3)
    expect(saved.reconnectBaseDelayMs).toBe(250)

    /*
     * Applied on save, not only at the next launch. Without this the page could say
     * "saved" while the manager walked the old numbers for the rest of the session.
     */
    expect(mocks.applyReconnectSettings).toHaveBeenCalledTimes(1)
    const applied = mocks.applyReconnectSettings.mock.calls[0][0]
    expect(applied.reconnectMaxAttempts).toBe(3)
    expect(applied.reconnectBaseDelayMs).toBe(250)
  })

  it('clearing a field removes the key instead of writing zero', async () => {
    /*
     * `0` is not "unset" to the ladder — it reads `maxAttempts` directly, so a stored 0
     * would mean "one attempt, never retry". A cleared field has to leave the blob
     * without the key so startup resolves the shipped default.
     */
    mocks.getAppSettings.mockResolvedValue({
      ...baseSettings,
      reconnectMaxAttempts: 9,
      reconnectBaseDelayMs: 800,
    })
    render(<SettingsView />)
    await openConnectionTab()

    const attempts = (await screen.findByTestId('reconnectMaxAttempts')) as HTMLInputElement
    expect(attempts.value).toBe('9')
    fireEvent.change(attempts, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: en['common.save'] }))

    await waitFor(() => expect(mocks.saveAppSettings).toHaveBeenCalledTimes(1))
    const [saved, options] = mocks.saveAppSettings.mock.calls[0]
    /*
     * ## A merge cannot express removal — measured through the GUI
     *
     * The draft drops the key, but `saveAppSettings` merges over the stored row, so the
     * absence alone puts the old value back. The spec for this panel caught it on a real
     * build: the field was emptied, Save was clicked, and the row still held the number.
     * The key has to be named as a removal.
     */
    expect('reconnectMaxAttempts' in saved).toBe(false)
    expect(options?.removeKeys).toEqual(['reconnectMaxAttempts'])
    // The other field was not touched, so it stays.
    expect(saved.reconnectBaseDelayMs).toBe(800)
  })

  it('a cleared field still counts as an unsaved change', async () => {
    /*
     * The Save button is `disabled={!dirty}`, and `dirty` is a `JSON.stringify`
     * comparison. A draft holding `{reconnectMaxAttempts: undefined}` serialises
     * identically to one without the key, so a naive updater would leave the button
     * greyed out and the user unable to save the clearing they just made.
     */
    mocks.getAppSettings.mockResolvedValue({
      ...baseSettings,
      reconnectMaxAttempts: 4,
    })
    render(<SettingsView />)
    await openConnectionTab()

    const save = screen.getByRole('button', {
      name: en['common.save'],
    }) as HTMLButtonElement
    expect(save.disabled).toBe(true)

    fireEvent.change(await screen.findByTestId('reconnectMaxAttempts'), {
      target: { value: '' },
    })
    await waitFor(() => expect(save.disabled).toBe(false))
  })

  it('a non-positive or non-numeric entry is treated as "not set"', async () => {
    /*
     * Starts from *stored* numbers on purpose. Entering garbage over an empty field
     * leaves the draft equal to the saved row, the Save button stays disabled, and the
     * case would prove nothing — it has to be a real change from a real value.
     */
    mocks.getAppSettings.mockResolvedValue({
      ...baseSettings,
      reconnectBaseDelayMs: 400,
      reconnectMaxAttempts: 6,
    })
    render(<SettingsView />)
    await openConnectionTab()

    fireEvent.change(await screen.findByTestId('reconnectBaseDelayMs'), {
      target: { value: '-3' },
    })
    fireEvent.change(screen.getByTestId('reconnectMaxAttempts'), {
      target: { value: 'abc' },
    })
    fireEvent.click(screen.getByRole('button', { name: en['common.save'] }))

    await waitFor(() => expect(mocks.saveAppSettings).toHaveBeenCalledTimes(1))
    const saved = mocks.saveAppSettings.mock.calls[0][0]
    expect('reconnectBaseDelayMs' in saved).toBe(false)
    expect('reconnectMaxAttempts' in saved).toBe(false)
  })
})

describe('RC TASK 15 — the explicit reset goes through the same write pipeline', () => {
  const stored = {
    ...baseSettings,
    reconnectMaxAttempts: 9,
    reconnectBaseDelayMs: 4000,
  }

  it('is disabled when nothing is stored, because there is nothing to reset', async () => {
    mocks.getAppSettings.mockResolvedValue({ ...baseSettings })
    render(<SettingsView />)
    await openConnectionTab()

    const button = (await screen.findByTestId('reconnect-reset-default')) as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  it('is enabled when only one of the two keys is stored, and removes both', async () => {
    mocks.getAppSettings.mockResolvedValue({
      ...baseSettings,
      reconnectMaxAttempts: 3,
    })
    render(<SettingsView />)
    await openConnectionTab()

    const button = (await screen.findByTestId('reconnect-reset-default')) as HTMLButtonElement
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    fireEvent.click(screen.getByRole('button', { name: en['common.save'] }))

    await waitFor(() => expect(mocks.saveAppSettings).toHaveBeenCalledTimes(1))
    const [saved, options] = mocks.saveAppSettings.mock.calls[0]
    expect('reconnectMaxAttempts' in saved).toBe(false)
    expect('reconnectBaseDelayMs' in saved).toBe(false)
    expect([...(options?.removeKeys ?? [])].sort()).toEqual([
      'reconnectBaseDelayMs',
      'reconnectMaxAttempts',
    ])
  })

  it('does not write anything until the user clicks Save', async () => {
    mocks.getAppSettings.mockResolvedValue({ ...stored })
    render(<SettingsView />)
    await openConnectionTab()

    fireEvent.click(await screen.findByTestId('reconnect-reset-default'))
    /*
     * Reset is a draft edit. A reset that saved immediately would make the explicit
     * Save button meaningless and would defeat the user's ability to abandon it.
     */
    expect(mocks.saveAppSettings).not.toHaveBeenCalled()
    expect(mocks.applyReconnectSettings).not.toHaveBeenCalled()
  })

  it('removes both keys through saveAppSettings and applies the default policy', async () => {
    /*
     * The whole point of routing this through the existing pipeline: the keys are
     * *removed*, not written as the current default numbers. Writing 5 and 500 would
     * freeze today's values into the profile and defeat "absent means the shipped
     * default".
     */
    mocks.getAppSettings.mockResolvedValue({ ...stored })
    render(<SettingsView />)
    await openConnectionTab()

    fireEvent.click(await screen.findByTestId('reconnect-reset-default'))
    fireEvent.click(screen.getByRole('button', { name: en['common.save'] }))

    await waitFor(() => expect(mocks.saveAppSettings).toHaveBeenCalledTimes(1))
    const [saved, options] = mocks.saveAppSettings.mock.calls[0]
    expect(saved.reconnectMaxAttempts).toBeUndefined()
    expect(saved.reconnectBaseDelayMs).toBeUndefined()
    expect([...(options?.removeKeys ?? [])].sort()).toEqual([
      'reconnectBaseDelayMs',
      'reconnectMaxAttempts',
    ])
    expect(mocks.applyReconnectSettings).toHaveBeenCalledTimes(1)
  })

  it('clears what the fields showed, so the user sees the reset', async () => {
    mocks.getAppSettings.mockResolvedValue({ ...stored })
    render(<SettingsView />)
    await openConnectionTab()

    const attempts = (await screen.findByTestId('reconnectMaxAttempts')) as HTMLInputElement
    expect(attempts.value).toBe('9')
    fireEvent.click(screen.getByTestId('reconnect-reset-default'))
    expect((screen.getByTestId('reconnectMaxAttempts') as HTMLInputElement).value).toBe('')
    expect((screen.getByTestId('reconnectBaseDelayMs') as HTMLInputElement).value).toBe('')
  })

  it('does not touch a field the user edited after the reset', async () => {
    /*
     * Order matters: reset, then type, then save. The typed value has to win, otherwise
     * the reset button would silently discard everything the user did after clicking it.
     */
    mocks.getAppSettings.mockResolvedValue({ ...stored })
    render(<SettingsView />)
    await openConnectionTab()

    fireEvent.click(await screen.findByTestId('reconnect-reset-default'))
    fireEvent.change(screen.getByTestId('reconnectMaxAttempts'), { target: { value: '7' } })
    fireEvent.click(screen.getByRole('button', { name: en['common.save'] }))

    await waitFor(() => expect(mocks.saveAppSettings).toHaveBeenCalledTimes(1))
    const [saved, options] = mocks.saveAppSettings.mock.calls[0]
    expect(saved.reconnectMaxAttempts).toBe(7)
    expect(saved.reconnectBaseDelayMs).toBeUndefined()
    expect([...(options?.removeKeys ?? [])]).toEqual(['reconnectBaseDelayMs'])
  })

  it('reset affects only the two reconnect keys', async () => {
    mocks.getAppSettings.mockResolvedValue({ ...stored, fontSize: 18 })
    render(<SettingsView />)
    await openConnectionTab()

    fireEvent.click(await screen.findByTestId('reconnect-reset-default'))
    fireEvent.click(screen.getByRole('button', { name: en['common.save'] }))

    await waitFor(() => expect(mocks.saveAppSettings).toHaveBeenCalledTimes(1))
    const [saved] = mocks.saveAppSettings.mock.calls[0]
    expect(saved.fontSize).toBe(18)
  })
})
