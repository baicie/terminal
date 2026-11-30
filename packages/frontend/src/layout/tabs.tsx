import { useEffect, useRef, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useAppStore } from '@/store/app'
import { getTabDisplayLabel } from '@/features/terminal/services/terminal-title'
import { MenuTabItem } from './menu-tab-item'

const MenuTabs: React.FC = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const tabs = useAppStore(state => state.tabs)
  const activeTabId = useAppStore(state => state.activeTabId)
  const removeTab = useAppStore(state => state.removeTab)
  const setActiveTab = useAppStore(state => state.setActiveTab)
  const splitTab = useAppStore(state => state.splitTab)
  const closeSplit = useAppStore(state => state.closeSplit)
  const moveTab = useAppStore(state => state.moveTab)
  const activeRef = useRef<HTMLDivElement>(null)
  const tabListRef = useRef<HTMLDivElement>(null)
  const splitIds = tabs.map(tab => tab.splitId)

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeTabId])

  if (tabs.length === 0) return null

  const activate = (tabId: string) => {
    setActiveTab(tabId)
    navigate('/terminal')
  }

  const onKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const nextIndex =
      event.key === 'ArrowRight'
        ? (index + 1) % tabs.length
        : event.key === 'ArrowLeft'
          ? (index - 1 + tabs.length) % tabs.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? tabs.length - 1
              : null
    if (nextIndex === null) return

    event.preventDefault()
    activate(tabs[nextIndex].id)
    const buttons =
      tabListRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    buttons?.[nextIndex]?.focus()
  }

  return (
    <div
      ref={tabListRef}
      role="tablist"
      aria-orientation="horizontal"
      aria-label={t('tabs.sessions')}
      className="flex min-w-0 items-center gap-0.5 overflow-x-auto overscroll-x-contain"
    >
      {tabs.map((tab, index) => {
        const active = activeTabId === tab.id
        // `data-tab-type` below: this label is not a stable identifier.
        const displayLabel = getTabDisplayLabel(tab)
        const split = Boolean(tab.splitId)
        const groupStart = split ? splitIds.indexOf(tab.splitId) : index
        const groupEnd = split ? splitIds.lastIndexOf(tab.splitId) : index
        const canMoveLeft = groupStart > 0
        const canMoveRight = groupEnd < tabs.length - 1
        const canSplit = !split && tab.type !== 'serial'

        return (
          <MenuTabItem
            key={tab.id}
            tab={tab}
            index={index}
            active={active}
            displayLabel={displayLabel}
            canMoveLeft={canMoveLeft}
            canMoveRight={canMoveRight}
            canSplit={canSplit}
            split={split}
            activeRef={active ? activeRef : undefined}
            onActivate={activate}
            onKeyDown={onKeyDown}
            onMove={moveTab}
            onSplit={splitTab}
            onCloseSplit={closeSplit}
            onClose={removeTab}
          />
        )
      })}
    </div>
  )
}
export default MenuTabs
