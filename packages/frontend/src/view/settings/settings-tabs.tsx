import type { AppSettings } from '@/service/database'
import type { ModelProfilePublic } from '@/features/ai/model-profile'
import { useTranslation } from 'react-i18next'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { SettingsTab } from '@/features/settings/settings-catalog'
import { ShortcutsSettings } from '@/components/settings-dialog/shortcuts-settings'
import { AboutSettings } from './about-settings'
import { AppearanceSettings } from './appearance-settings'
import { ConnectionSettings } from './connection-settings'
import { CredentialStorageStatus } from './credential-storage-status'
import { DataSettings } from './data-settings'
import { ExtensionSettings } from './extension-settings'
import { GeneralSettings } from './general-settings'
import { ModelProfileEditor } from './ai-profile-editor'
import { StorageSettings } from './storage-settings'
import { TeamSettings } from './team-settings'
import { TerminalSettings } from './terminal-settings'
import { TransfersSettings } from './transfers-settings'

interface SettingsTabsProps {
  settings: AppSettings
  activeTab: SettingsTab
  onTabChange: (tab: SettingsTab) => void
  updateSetting: <K extends keyof AppSettings>(
    key: K,
    value: AppSettings[K],
  ) => void
  onReconnectChange: (
    patch: Partial<AppSettings>,
    cleared?: readonly string[],
  ) => void
  aiProfiles: ModelProfilePublic[]
  onAiChanged: () => Promise<void> | void
}

export function SettingsTabs({
  settings,
  activeTab,
  onTabChange,
  updateSetting,
  onReconnectChange,
  aiProfiles,
  onAiChanged,
}: SettingsTabsProps) {
  const { t } = useTranslation()

  return (
    <Tabs
      value={activeTab}
      onValueChange={value => onTabChange(value as SettingsTab)}
      className="w-full max-w-3xl"
    >
      <TabsList className="mb-2 grid h-auto w-full grid-cols-3 sm:grid-cols-9">
        <TabsTrigger value="general">{t('settings.general')}</TabsTrigger>
        <TabsTrigger value="terminal">{t('settings.terminal')}</TabsTrigger>
        <TabsTrigger value="appearance">{t('settings.appearance')}</TabsTrigger>
        <TabsTrigger value="connection">{t('settings.connection')}</TabsTrigger>
        <TabsTrigger value="shortcuts">
          {t('settings.shortcutsTab')}
        </TabsTrigger>
        <TabsTrigger value="security">{t('settings.security')}</TabsTrigger>
        <TabsTrigger value="transfers">{t('settings.transfers')}</TabsTrigger>
        <TabsTrigger value="ai">{t('settings.ai.title')}</TabsTrigger>
        <TabsTrigger value="about">{t('settings.about')}</TabsTrigger>
      </TabsList>

      <TabsList className="mb-6 grid h-auto w-full grid-cols-4">
        <TabsTrigger value="storage">{t('settings.storage')}</TabsTrigger>
        <TabsTrigger value="team">{t('settings.team')}</TabsTrigger>
        <TabsTrigger value="extensions">
          {t('settings.extensions.title')}
        </TabsTrigger>
        <TabsTrigger value="data">{t('settings.data')}</TabsTrigger>
      </TabsList>

      <TabsContent value="general">
        <GeneralSettings
          settings={settings}
          onSettingChange={updateSetting}
        />
      </TabsContent>

      <TabsContent value="appearance">
        <AppearanceSettings
          settings={settings}
          onSettingChange={updateSetting}
        />
      </TabsContent>

      <TabsContent value="terminal">
        <TerminalSettings settings={settings} onSettingChange={updateSetting} />
      </TabsContent>

      <TabsContent value="connection">
        <ConnectionSettings
          settings={settings}
          onSettingChange={updateSetting}
          onReconnectChange={onReconnectChange}
        />
      </TabsContent>

      <TabsContent value="shortcuts">
        <ShortcutsSettings />
      </TabsContent>

      <TabsContent value="security">
        <CredentialStorageStatus />
      </TabsContent>

      <TabsContent value="transfers">
        <TransfersSettings />
      </TabsContent>

      <TabsContent value="storage">
        <StorageSettings settings={settings} onSettingChange={updateSetting} />
      </TabsContent>

      <TabsContent value="team">
        <TeamSettings />
      </TabsContent>

      <TabsContent value="ai">
        <ModelProfileEditor profiles={aiProfiles} onChanged={onAiChanged} />
      </TabsContent>

      <TabsContent value="about">
        <AboutSettings />
      </TabsContent>

      <TabsContent value="extensions">
        <ExtensionSettings
          enabled={settings.enabledExtensions ?? []}
          onChange={enabled => updateSetting('enabledExtensions', enabled)}
        />
      </TabsContent>

      <TabsContent value="data">
        <DataSettings />
      </TabsContent>
    </Tabs>
  )
}
