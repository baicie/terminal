import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./connection', () => ({
  executeQuery: vi.fn(),
  select: vi.fn(),
}))

import { executeQuery, select } from './connection'
import { defaultSettings, getAppSettings, saveAppSettings } from './settings'

const writeCalls = () => vi.mocked(executeQuery).mock.calls

function storedValue(fields: Record<string, unknown>) {
  return [{ value: JSON.stringify(fields) }] as never
}

function lastWrittenSettings(): Record<string, unknown> {
  const calls = writeCalls()
  /*
   * The **last** write, not the only one: `getAppSettings` performs the terminal-theme
   * migration inside the read, so a save that reads first produces two writes. Taking
   * `calls[0]` would assert against the migration, not the save.
   */
  expect(calls.length).toBeGreaterThan(0)
  const [sql, params = []] = calls[calls.length - 1]
  expect(sql).toContain('INSERT OR REPLACE INTO settings')
  expect(params[0]).toBe('app_settings')
  return JSON.parse(params[1] as string) as Record<string, unknown>
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(executeQuery).mockResolvedValue({ rowsAffected: 1 } as never)
})

describe('terminalThemeLight default and one-time migration', () => {
  it('defaults a fresh install to the pure-white github-light theme', async () => {
    vi.mocked(select).mockResolvedValue([] as never)

    const settings = await getAppSettings()

    expect(settings.theme).toBe('light')
    expect(settings.terminalTheme).toBe('github-light')
    expect(defaultSettings.terminalThemeLight).toBe('github-light')
    expect(defaultSettings.terminalThemeLightMigrated).toBe(false)
    expect(defaultSettings.language).toBe('cn')
    expect(settings.terminalThemeLight).toBe('github-light')
    expect(settings.language).toBe('cn')
    expect(settings.terminalThemeDark).toBe('one-dark')
    expect(settings.terminalThemeLightMigrated).toBe(true)
    expect(writeCalls()).toHaveLength(0)
  })

  it.each([undefined, 'dark', 'system'] as const)(
    'reads a partial settings row with saved appearance %s',
    async theme => {
      vi.mocked(select).mockResolvedValueOnce(
        storedValue({ theme, language: 'cn' }),
      )
      const settings = await getAppSettings()
      expect(settings.theme).toBe(theme ?? 'light')
      expect(settings.language).toBe('cn')
    },
  )

  it('removes a named key instead of keeping the stored value', async () => {
    /*
     * ## Measured through the GUI, not invented
     *
     * The reconnect panel treats an empty field as "use the shipped default", and the
     * shipped default is a real state (`5`), not `0` and not whatever the row held
     * before. `saveAppSettings` merged the patch over the stored row, so a key the
     * caller had removed came back: the field was emptied, Save was clicked, and after a
     * reload the old number was there again.
     *
     * A merge cannot express removal, so removals are named.
     */
    vi.mocked(select).mockResolvedValueOnce(
      storedValue({ reconnectMaxAttempts: 9, reconnectBaseDelayMs: 800 }),
    )

    await saveAppSettings(
      { reconnectBaseDelayMs: 800 },
      { removeKeys: ['reconnectMaxAttempts'] },
    )

    const written = lastWrittenSettings()
    expect('reconnectMaxAttempts' in written).toBe(false)
    expect(written.reconnectBaseDelayMs).toBe(800)
  })

  it('leaves every other optional field alone when nothing is named for removal', async () => {
    /*
     * The guard on the fix: this function is called with a whole `AppSettings` row whose
     * optional fields may legitimately be absent. Removal must never be inferred from an
     * absent field, or saving the settings page would delete unrelated preferences.
     */
    vi.mocked(select).mockResolvedValueOnce(
      storedValue({ customPrompt: 'keep me', reconnectMaxAttempts: 2 }),
    )

    await saveAppSettings({ terminalThemeLight: 'nord' })

    const written = lastWrittenSettings()
    expect(written.customPrompt).toBe('keep me')
    expect(written.reconnectMaxAttempts).toBe(2)
  })

  it('persists the settled flag so a fresh install keeping solarized-light sticks', async () => {
    vi.mocked(select).mockResolvedValueOnce([] as never)

    await saveAppSettings({ terminalThemeLight: 'solarized-light' })

    const written = lastWrittenSettings()
    expect(written.terminalThemeLight).toBe('solarized-light')
    expect(written.terminalThemeLightMigrated).toBe(true)

    vi.mocked(select).mockResolvedValueOnce(storedValue(written))
    vi.mocked(executeQuery).mockClear()

    const settings = await getAppSettings()

    expect(settings.terminalThemeLight).toBe('solarized-light')
    expect(writeCalls()).toHaveLength(0)
  })

  it('migrates the legacy solarized-light default once and persists the flag', async () => {
    vi.mocked(select).mockResolvedValue(
      storedValue({ theme: 'light', terminalThemeLight: 'solarized-light' }),
    )

    const settings = await getAppSettings()

    expect(settings.terminalThemeLight).toBe('github-light')
    expect(settings.theme).toBe('light')
    const written = lastWrittenSettings()
    expect(written.terminalThemeLight).toBe('github-light')
    expect(written.terminalThemeDark).toBe('one-dark')
    expect(written.terminalThemeLightMigrated).toBe(true)
  })

  it('keeps a user who deliberately picks solarized-light after migrating', async () => {
    vi.mocked(select).mockResolvedValue(
      storedValue({
        terminalThemeLight: 'solarized-light',
        terminalThemeLightMigrated: true,
      }),
    )

    const settings = await getAppSettings()

    expect(settings.terminalThemeLight).toBe('solarized-light')
    expect(writeCalls()).toHaveLength(0)
  })

  it('stamps the flag on old installs that never used the legacy default', async () => {
    vi.mocked(select).mockResolvedValue(
      storedValue({ terminalThemeLight: 'one-light' }),
    )

    const settings = await getAppSettings()

    expect(settings.terminalThemeLight).toBe('one-light')
    const written = lastWrittenSettings()
    expect(written.terminalThemeLight).toBe('one-light')
    expect(written.terminalThemeLightMigrated).toBe(true)
  })
})
