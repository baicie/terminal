import type { AppSettings } from '@/service/database'
import { Loader2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  ViewContainer,
  ViewContent,
  ViewHeader,
} from '@/components/view-container'
import i18nCore from '@/locales'
import {
  getAppSettings,
  saveAppSettings,
} from '@/service/database'
import { useAppStore } from '@/store/app'

import {
  reconnectRemoveKeys,
  useReconnectDraft,
} from './reconnect-settings-patch'

import { applyReconnectSettings } from '@/service/database/app-settings-reconnect-apply'
import { useAiRuntime } from '@/features/ai/use-ai-runtime'
import {
  applyEnabledExtensions,
  nextExtensionListSequence,
} from '@/features/extensions/apply-enabled-extensions'
import { persistAndApplyExtensionToggle } from './persist-extension-toggle'
import { SettingsTabs } from './settings-tabs'
import type { SettingsTab } from '@/features/settings/settings-catalog'

interface SettingsViewProps {
  initialTab?: SettingsTab
  focusField?: string | null
  onTabChange?: (tab: SettingsTab) => void
}

const SettingsView: React.FC<SettingsViewProps> = ({
  initialTab = 'appearance',
  focusField = null,
  onTabChange,
}) => {
  const { t } = useTranslation()
  const app = useAppStore()
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [savedSettings, setSavedSettings] = useState<AppSettings | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab)
  const ai = useAiRuntime()

  useEffect(() => {
    setActiveTab(initialTab)
  }, [initialTab])

  useEffect(() => {
    if (status !== 'ready' || !focusField) return
    // The selected tab's panel mounts in this commit. Defer one task so the field
    // exists before focus moves; scrolling is best-effort and must not break a
    // headless test where it is unavailable.
    const timer = setTimeout(() => {
      const target = document.getElementById(focusField)
      if (!target) return
      target.scrollIntoView?.({ block: 'center' })
      target.focus?.({ preventScroll: true })
    }, 0)
    return () => clearTimeout(timer)
  }, [status, focusField, activeTab])

  const selectTab = (tab: SettingsTab) => {
    setActiveTab(tab)
    onTabChange?.(tab)
  }

  const dirty = settings !== null && savedSettings !== null
    && JSON.stringify(settings) !== JSON.stringify(savedSettings)
  // A preview the user never saved must not survive leaving the page: it would
  // make the app look like it persisted a language/theme that the database
  // does not have.
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty
  const savedRef = useRef<AppSettings | null>(savedSettings)
  savedRef.current = savedSettings

  useEffect(() => {
    void loadSettings()
    return () => {
      const saved = savedRef.current
      if (!dirtyRef.current || saved === null) return
      app.setTheme(saved.theme)
      app.setLanguage(saved.language)
      void i18nCore.changeLanguage(saved.language)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const loadSettings = async () => {
    setStatus('loading')
    setLoadError(null)
    try {
      const loaded = await getAppSettings()
      setSettings(loaded)
      setSavedSettings(loaded)
      setStatus('ready')
    } catch (error) {
      console.error('Failed to load settings:', error)
      setLoadError(error instanceof Error ? error.message : String(error))
      setStatus('error')
    }
  }

  // A cleared reconnect field means "remove this key so the default applies"; a merge
  // cannot express that. See `useReconnectDraft`.
  const reconnectDraft = useReconnectDraft<AppSettings>(setSettings)
  const updateReconnect = (patch: Partial<AppSettings>, cleared: readonly string[] = []) =>
    reconnectDraft.apply(patch, cleared)

  const handleSave = async () => {
    if (!settings || saving) return
    setSaving(true)
    try {
      // Claimed before the write: the page's `settings` was read when it loaded, so
      // this list describes that moment, not the one the write lands in.
      const extensionListSequence = nextExtensionListSequence()
      await saveAppSettings(settings, {
        removeKeys: reconnectRemoveKeys(settings, reconnectDraft.removedKeys()),
      })
      reconnectDraft.resetRemoved()
      setSavedSettings(settings)
      // DDQ16 — take effect now, not at the next launch. Without this the page would
      // say "saved" while every ladder for the rest of the session walked old numbers.
      applyReconnectSettings(settings)
      app.setTheme(settings.theme)
      app.setLanguage(settings.language)
      await i18nCore.changeLanguage(settings.language)
      // A saved switch that did not take effect would read as "on" while nothing
      // runs. The registry is told at the same moment the setting is written.
      await applyEnabledExtensions({
        ids: settings.enabledExtensions ?? [],
        sequence: extensionListSequence,
      })
      toast.success(t('settings.saved'))
    } catch (error) {
      console.error('Failed to save settings:', error)
      toast.error(t('settings.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  const updateSetting = <K extends keyof AppSettings>(
    key: K,
    value: AppSettings[K],
  ) => {
    if (settings) {
      setSettings({ ...settings, [key]: value })
    }
    if (key === 'theme') {
      app.setTheme(value as AppSettings['theme'])
    }
    if (key === 'language') {
      app.setLanguage(value as string)
      void i18nCore.changeLanguage(value as string)
    }
    /*
     * Extensions apply on toggle, not only on save.
     *
     * Measured in the GUI: clicking the snippet dock's switch rendered it "checked"
     * while `registry.list()` still reported `active: []`, `menusFor` was empty and the
     * dock still said "turned off" — because `applyExtensionSettings` ran only inside
     * `handleSave`. A user who toggles the switch and switches to the terminal sees
     * nothing happen, with no hint that a Save button elsewhere is required.
     *
     * Theme and language already apply immediately for the same reason: they are
     * visible preferences, and a preference that appears to apply and does not is
     * worse than one that does not appear to apply at all.
     */
    if (key === 'enabledExtensions') {
      void persistAndApplyExtensionToggle(value as string[], {
        onSaved: saved =>
          setSavedSettings(current =>
            current === null ? current : { ...current, enabledExtensions: saved },
          ),
        onError: error => {
          console.error('Failed to persist extension settings:', error)
          toast.error(t('settings.saveFailed'))
        },
      })
    }
  }

  if (status === 'loading') {
    return (
      <ViewContainer>
        <ViewContent className="flex items-center justify-center">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </ViewContent>
      </ViewContainer>
    )
  }

  if (status === 'error' || settings === null) {
    return (
      <ViewContainer>
        <ViewContent className="flex items-center justify-center p-6">
          <div className="max-w-md space-y-3 text-center">
            <p className="font-medium text-destructive">
              {t('settings.loadFailed')}
            </p>
            {loadError ? (
              <p className="font-mono text-xs break-all text-muted-foreground">
                {loadError}
              </p>
            ) : null}
            <Button variant="outline" onClick={() => void loadSettings()}>
              {t('common.retry')}
            </Button>
          </div>
        </ViewContent>
      </ViewContainer>
    )
  }

  return (
    <ViewContainer>
      <ViewHeader
        title={t('settings.title')}
        description={t('settings.description')}
      />

      <ViewContent className="px-6 pb-6">
        <SettingsTabs
          settings={settings}
          activeTab={activeTab}
          onTabChange={selectTab}
          updateSetting={updateSetting}
          onReconnectChange={updateReconnect}
          aiProfiles={ai.profiles}
          onAiChanged={() => ai.reload()}
        />

        <div className="mt-6 flex items-center gap-3 border-t pt-4">
          <Button onClick={handleSave} size="lg" disabled={saving || !dirty}>
            {saving ? t('settings.saving') : t('common.save')}
          </Button>
          {dirty ? (
            <span className="text-xs text-muted-foreground">
              {t('settings.unsavedChanges')}
            </span>
          ) : null}
        </div>
      </ViewContent>
    </ViewContainer>
  )
}

export default SettingsView
