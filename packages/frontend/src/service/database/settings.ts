/**
 * Settings CRUD 操作
 */
import { DEFAULT_APP_THEME, DEFAULT_LIGHT_TERMINAL_PRESET } from '@/utils/appearance-defaults'
import { executeQuery, select } from './connection'
import type { AppSettings } from './types'

/** 旧版本浅色终端主题默认值，仅用于一次性迁移识别 */
const LEGACY_TERMINAL_THEME_LIGHT = 'solarized-light'

export const defaultSettings: AppSettings = {
  theme: DEFAULT_APP_THEME,
  language: 'en',
  fontSize: 14,
  fontFamily: 'Menlo, Monaco, "Courier New", monospace',
  cursorStyle: 'block',
  cursorBlink: true,
  scrollback: 10000,
  copyOnSelect: false,
  pasteOnMiddleClick: true,
  allowProposedApi: true,
  dataStorageMode: 'local',
  syncServiceType: 'webdav',
  syncServiceEndpoint: '',
  syncServiceUsername: '',
  syncServiceToken: '',
  syncServiceBucket: '',
  syncServiceRegion: '',
  terminalTheme: DEFAULT_LIGHT_TERMINAL_PRESET,
  terminalThemeDark: 'one-dark',
  terminalThemeLight: DEFAULT_LIGHT_TERMINAL_PRESET,
  terminalThemeLightMigrated: false,
  minimizeToTray: false,
  nativeNotifications: true,
  notifyOnlyWhenUnfocused: true,
}

export async function getSetting<T>(key: string, defaultValue: T): Promise<T> {
  const results = await select<{ value: string }>(
    'SELECT value FROM settings WHERE key = ?',
    [key],
  )
  if (results.length === 0) {
    return defaultValue
  }
  try {
    return JSON.parse(results[0].value) as T
  } catch {
    return defaultValue
  }
}

export async function setSetting<T>(key: string, value: T): Promise<void> {
  const jsonValue = JSON.stringify(value)
  await executeQuery(
    'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)',
    [key, jsonValue],
  )
}

export async function getAppSettings(): Promise<AppSettings> {
  const stored = await getSetting<Partial<AppSettings> | null>(
    'app_settings',
    null,
  )
  if (typeof stored !== 'object' || stored === null) {
    // 全新安装没有存量数据可迁移；在内存里即标记完成，首次保存会把它落库，
    // 否则用户在首次保存前后选定的 solarized-light 会被随后的迁移覆盖
    return { ...defaultSettings, terminalThemeLightMigrated: true }
  }
  const settings: AppSettings = { ...defaultSettings, ...stored }
  if (stored.terminalThemeLightMigrated) {
    return settings
  }
  // 一次性迁移：只有存量数据仍等于旧默认值时改写，之后标记位永久锁住用户选择
  const migrated: AppSettings = {
    ...settings,
    terminalThemeLight:
      settings.terminalThemeLight === LEGACY_TERMINAL_THEME_LIGHT
        ? 'github-light'
        : settings.terminalThemeLight,
    terminalThemeLightMigrated: true,
  }
  try {
    await setSetting('app_settings', migrated)
  } catch (e) {
    // 写回失败不阻断设置读取，下次启动按同样条件重试（幂等）
    console.warn('Failed to persist terminal theme migration:', e)
  }
  return migrated
}

/**
 * Persist a settings patch, merged over the current row.
 *
 * ## Why an explicit `undefined` deletes the key
 *
 * A plain `{...current, ...settings}` cannot express removal: a key the caller left out
 * keeps the stored value, and — because `JSON.stringify` drops `undefined` — a key passed
 * as `undefined` *also* keeps it. Measured through the GUI: clearing the reconnect
 * attempt field wrote `{reconnectMaxAttempts: undefined}` into the draft, the merge put
 * the old number back, and the field the user had just emptied came back after a reload.
 *
 * The reconnect settings are the case that made this matter: absent means "use the shipped
 * default", which is a real, different state from `5`. So a key present with value
 * `undefined` is treated as a removal, and the key is deleted after the merge.
 *
 * Callers that never pass `undefined` see exactly the previous behaviour.
 */
export async function saveAppSettings(
  settings: Partial<AppSettings>,
  options: { removeKeys?: readonly string[] } = {},
): Promise<void> {
  const current = await getAppSettings()
  const merged: Record<string, unknown> = { ...current, ...settings }
  /*
   * Removals are named explicitly rather than inferred from `undefined`.
   *
   * Inferring would be shorter and wrong: this function is called with a whole
   * `AppSettings` row, and several of its fields are optional, so an absent optional
   * field is indistinguishable from one the caller wants gone. A caller that means
   * "remove this key" says so.
   */
  for (const key of options.removeKeys ?? []) delete merged[key]
  await setSetting('app_settings', merged)
}
