/**
 * Stable links into Settings.
 *
 * The command palette must be able to land on the control a result names, not just
 * open the page. A result carries a section and (when there is one) the DOM id of the
 * field, so navigation and focus use the same vocabulary as the form itself.
 *
 * These ids are intentionally not translated: they are links, not labels. The
 * translation keys beside them are only for the palette row.
 */

export const SETTINGS_TABS = [
  'general',
  'terminal',
  'appearance',
  'connection',
  'shortcuts',
  'security',
  'transfers',
  'ai',
  'about',
  'storage',
  'team',
  'extensions',
  'data',
] as const

export type SettingsTab = (typeof SETTINGS_TABS)[number]

export interface SettingsTarget {
  id: string
  tab: SettingsTab
  field?: string
  titleKey: string
  sectionKey: string
}

export const SETTINGS_TARGETS: readonly SettingsTarget[] = [
  {
    id: 'general',
    tab: 'general',
    titleKey: 'settings.general',
    sectionKey: 'settings.general',
  },
  {
    id: 'language',
    tab: 'general',
    field: 'language',
    titleKey: 'settings.language',
    sectionKey: 'settings.general',
  },
  {
    id: 'appearance',
    tab: 'appearance',
    titleKey: 'settings.appearance',
    sectionKey: 'settings.appearance',
  },
  {
    id: 'theme',
    tab: 'appearance',
    field: 'settings-theme',
    titleKey: 'settings.theme',
    sectionKey: 'settings.appearance',
  },
  {
    id: 'terminal',
    tab: 'terminal',
    titleKey: 'settings.terminal',
    sectionKey: 'settings.terminal',
  },
  {
    id: 'font-size',
    tab: 'terminal',
    field: 'fontSize',
    titleKey: 'settings.fontSize',
    sectionKey: 'settings.terminal',
  },
  {
    id: 'font-family',
    tab: 'terminal',
    field: 'fontFamily',
    titleKey: 'settings.fontFamily',
    sectionKey: 'settings.terminal',
  },
  {
    id: 'cursor-blink',
    tab: 'terminal',
    field: 'cursorBlink',
    titleKey: 'settings.cursorBlink',
    sectionKey: 'settings.terminal',
  },
  {
    id: 'scrollback',
    tab: 'terminal',
    field: 'scrollback',
    titleKey: 'settings.scrollbackLines',
    sectionKey: 'settings.terminal',
  },
  {
    id: 'connection',
    tab: 'connection',
    titleKey: 'settings.connection',
    sectionKey: 'settings.connection',
  },
  {
    id: 'copy-on-select',
    tab: 'connection',
    field: 'copyOnSelect',
    titleKey: 'settings.copyOnSelect',
    sectionKey: 'settings.connection',
  },
  {
    id: 'paste-middle-click',
    tab: 'connection',
    field: 'pasteOnMiddleClick',
    titleKey: 'settings.pasteOnMiddleClick',
    sectionKey: 'settings.connection',
  },
  {
    id: 'proposed-api',
    tab: 'connection',
    field: 'allowProposedApi',
    titleKey: 'settings.allowProposedApi',
    sectionKey: 'settings.connection',
  },
  {
    id: 'reconnect-attempts',
    tab: 'connection',
    field: 'reconnectMaxAttempts',
    titleKey: 'settings.reconnectMaxAttempts',
    sectionKey: 'settings.connection',
  },
  {
    id: 'reconnect-delay',
    tab: 'connection',
    field: 'reconnectBaseDelayMs',
    titleKey: 'settings.reconnectBaseDelayMs',
    sectionKey: 'settings.connection',
  },
  {
    id: 'shortcuts',
    tab: 'shortcuts',
    titleKey: 'settings.shortcutsTab',
    sectionKey: 'settings.shortcutsTab',
  },
  {
    id: 'security',
    tab: 'security',
    titleKey: 'settings.security',
    sectionKey: 'settings.security',
  },
  {
    id: 'transfers',
    tab: 'transfers',
    titleKey: 'settings.transfers',
    sectionKey: 'settings.transfers',
  },
  {
    id: 'about',
    tab: 'about',
    titleKey: 'settings.about',
    sectionKey: 'settings.about',
  },
  {
    id: 'storage',
    tab: 'storage',
    titleKey: 'settings.storage',
    sectionKey: 'settings.storage',
  },
  {
    id: 'team',
    tab: 'team',
    titleKey: 'settings.team',
    sectionKey: 'settings.team',
  },
  {
    id: 'ai',
    tab: 'ai',
    titleKey: 'settings.ai.title',
    sectionKey: 'settings.ai.title',
  },
  {
    id: 'ai-add-profile',
    tab: 'ai',
    field: 'ai-profile-add',
    titleKey: 'settings.ai.add',
    sectionKey: 'settings.ai.title',
  },
  {
    id: 'extensions',
    tab: 'extensions',
    titleKey: 'settings.extensions.title',
    sectionKey: 'settings.extensions.title',
  },
  {
    id: 'data',
    tab: 'data',
    titleKey: 'settings.data',
    sectionKey: 'settings.data',
  },
]

export function settingsTabFromParam(value: string | null): SettingsTab {
  return SETTINGS_TABS.includes(value as SettingsTab)
    ? (value as SettingsTab)
    : 'appearance'
}

export function settingsPath(target: SettingsTarget): string {
  const query = new URLSearchParams({ tab: target.tab })
  if (target.field) query.set('field', target.field)
  return `/settings?${query.toString()}`
}
