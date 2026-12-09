import type { AppSettings, TerminalThemePreset } from '@/service/database/types'

export const DEFAULT_APP_THEME = 'light' satisfies AppSettings['theme']
export const DEFAULT_LIGHT_TERMINAL_PRESET =
  'github-light' satisfies TerminalThemePreset
