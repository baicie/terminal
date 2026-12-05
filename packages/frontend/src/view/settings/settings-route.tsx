import { useSettingsDeepLink } from '@/features/settings/use-settings-deep-link'
import SettingsView from './index'

/**
 * The router entry for Settings.
 *
 * Keeping the URL parsing here lets `SettingsView` remain a plain component that
 * tests can render without a router, while palette links still control both the tab
 * and the field that receives focus.
 */
export default function SettingsRoute() {
  const { activeTab, field, selectTab } = useSettingsDeepLink()
  return (
    <SettingsView
      initialTab={activeTab}
      focusField={field}
      onTabChange={selectTab}
    />
  )
}
