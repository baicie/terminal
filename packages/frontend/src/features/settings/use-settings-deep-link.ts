import { useSearchParams } from 'react-router-dom'
import { settingsTabFromParam, type SettingsTab } from './settings-catalog'

/**
 * Keep the selected Settings tab and a field focus target in the URL.
 *
 * The URL is the source of truth so a palette result can link to `?tab=terminal&
 * field=fontSize` and a normal reload lands in the same place. A manual tab change
 * clears `field` — switching tabs should not leave a stale focus request behind.
 */
export function useSettingsDeepLink() {
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = settingsTabFromParam(searchParams.get('tab'))
  const field = searchParams.get('field')

  const selectTab = (tab: SettingsTab) => {
    const next = new URLSearchParams(searchParams)
    next.set('tab', tab)
    next.delete('field')
    setSearchParams(next, { replace: true })
  }

  return { activeTab, field, selectTab }
}
