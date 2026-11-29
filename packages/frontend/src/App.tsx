import { useEffect } from 'react'
import { shortcutsService } from '@/service/shortcuts'
import { shortcutsSettingStorage } from '@/service/shortcuts-storage'
import { I18nextProvider, useTranslation } from 'react-i18next'
import { RouterProvider } from 'react-router-dom'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { toast } from 'sonner'
import locales from './locales'
import { router } from './router'
import {
  applyEnabledExtensions,
  nextExtensionListSequence,
} from '@/features/extensions/apply-enabled-extensions'
import { useAppStore } from './store/app'
import { useTeamStore } from './store/team'
import { getAppSettings } from './service/database'
import { applyNotificationPrefs } from './service/notifications'
import { syncCloseToTray } from './service/window-ux'
import { applyReconnectSettings } from './service/database/app-settings-reconnect-apply'
import { useTerminalHostWake } from './hooks/use-terminal-host-wake'
import {
  STARTUP_FALLBACK_DEFER_MS,
  STARTUP_TERMINAL_FALLBACK_MS,
  WORKSPACE_RECOVERY_RETRY_DELAYS_MS,
  useStartupWorkspaceRecovery,
} from './app-startup-recovery'

// Leave enough time for SQLite/workspace recovery while reserving most of the
// ten-second first-terminal budget for PTY startup and the shell prompt.
export {
  STARTUP_FALLBACK_DEFER_MS,
  STARTUP_TERMINAL_FALLBACK_MS,
  WORKSPACE_RECOVERY_RETRY_DELAYS_MS,
}

interface AppProps {
  /** Absolute attempt deadline supplied by the bootstrapper. */
  startupTerminalFallbackAt?: number
}

export default function App({ startupTerminalFallbackAt }: AppProps) {
  const { i18n, t } = useTranslation()
  const theme = useAppStore(s => s.theme)
  const language = useAppStore(s => s.language)
  const hydrateFromDatabase = useAppStore(s => s.hydrateFromDatabase)
  const initializeTeam = useTeamStore(s => s.initialize)

  useTerminalHostWake()

  useEffect(() => {
    void initializeTeam()
  }, [initializeTeam])

  // Shortcut bindings live in the settings table and must be in place before the
  // first keystroke is matched, so this runs before anything else can read them.
  useEffect(() => {
    shortcutsService.useStorage(shortcutsSettingStorage)
    void shortcutsService.hydrate()
  }, [])

  useStartupWorkspaceRecovery(startupTerminalFallbackAt)

  useEffect(() => {
    void (async () => {
      const hydrated = await hydrateFromDatabase()
      if (!hydrated) {
        // Without this the app silently falls back to default theme, language
        // and preferences, which reads as the user's own settings changing.
        toast.error(t('startup.settingsRestoreFailed'))
      }
      try {
        /*
         * Claimed *before* the read, not when the apply happens.
         *
         * Everything between here and the `applyEnabledExtensions` below awaits, so the
         * list this reads is a snapshot from earlier in the startup. If the user flips
         * a switch while those awaits are outstanding, their write is newer than this
         * one and this apply must lose — otherwise startup deactivates the extension
         * the user just enabled, with the switch still rendering "on".
         */
        const extensionListSequence = nextExtensionListSequence()
        const s = await getAppSettings()
        /*
         * F13 — the reconnect policy is applied **before** the remaining awaits.
         *
         * It used to sit after `syncCloseToTray` and the extension registry. Startup
         * workspace recovery runs in parallel and can open a restored tab's connection
         * while those awaits are outstanding, so a restored remote tab that failed once
         * walked the constructor defaults (500 ms × 5) instead of the numbers the user
         * chose. The settings read is the only await it needs, so applying right after
         * that read closes the window.
         *
         * `applyReconnectSettings` reads nothing else: without it the manager kept the
         * defaults its constructor resolved, because `new TerminalSessionManager()`
         * takes no arguments.
         */
        applyReconnectSettings(s)
        applyNotificationPrefs({
          nativeNotifications: s.nativeNotifications ?? true,
          notifyOnlyWhenUnfocused: s.notifyOnlyWhenUnfocused ?? true,
        })
        await syncCloseToTray(!!s.minimizeToTray)
        /*
         * Extensions the user enabled in a previous session.
         *
         * `enabledExtensions` is persisted, and the Settings page applies it on save and
         * on toggle — but nothing applied it at startup. A user who enabled the snippet
         * dock, quit and relaunched found the switch still on and the dock still saying
         * "turned off": the setting was stored and never read.
         *
         * `defaultEnabled: false` means an unlisted extension must stay off, so this is
         * an apply, not an enable-everything: `applyExtensionSettings` enables what the
         * list names and deactivates anything else that is running.
         */
        await applyEnabledExtensions({
          ids: s.enabledExtensions ?? [],
          sequence: extensionListSequence,
        })
      } catch (e) {
        console.warn('Failed to apply desktop UX prefs on startup:', e)
      }
    })()
  }, [hydrateFromDatabase, t])

  useEffect(() => {
    if (language && i18n.language !== language) {
      void i18n.changeLanguage(language)
    }
  }, [language, i18n])

  useEffect(() => {
    const applyTheme = (mode: string) => {
      const root = document.documentElement
      const dark =
        mode === 'dark' ||
        (mode === 'system' &&
          window.matchMedia('(prefers-color-scheme: dark)').matches)
      root.classList.toggle('dark', dark)
    }

    applyTheme(theme)

    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onSystemChange = () => {
      if (theme === 'system') applyTheme('system')
    }
    mq.addEventListener('change', onSystemChange)
    return () => mq.removeEventListener('change', onSystemChange)
  }, [theme])

  return (
    <TooltipProvider>
      <div className="h-screen w-screen overflow-hidden bg-background text-foreground">
        <I18nextProvider i18n={locales}>
          <RouterProvider router={router} />
          <Toaster />
        </I18nextProvider>
      </div>
    </TooltipProvider>
  )
}
