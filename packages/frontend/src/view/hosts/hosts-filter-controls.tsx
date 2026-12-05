import { ListChecks } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { Group } from '@/types'

export function HostsFilterControls({
  groups,
  groupFilter,
  onGroupFilterChange,
  selectionMode,
  onToggleSelectionMode,
}: {
  groups: readonly Group[]
  groupFilter: string
  onGroupFilterChange: (value: string) => void
  selectionMode: boolean
  onToggleSelectionMode: () => void
}) {
  const { t } = useTranslation()

  return (
    <>
      <Select value={groupFilter} onValueChange={onGroupFilterChange}>
        <SelectTrigger
          className="h-9 w-44"
          aria-label={t('hosts.filterByGroup')}
          data-testid="hosts-group-filter"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{t('hosts.allGroups')}</SelectItem>
          <SelectItem value="ungrouped">{t('hosts.ungrouped')}</SelectItem>
          {groups.map(group => (
            <SelectItem key={group.id} value={group.id}>
              {group.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Button
        variant={selectionMode ? 'default' : 'outline'}
        size="sm"
        className="h-9"
        onClick={onToggleSelectionMode}
        data-testid="hosts-toggle-selection"
      >
        <ListChecks className="size-4" data-icon="inline-start" />
        {selectionMode ? t('hosts.cancelSelection') : t('hosts.select')}
      </Button>
    </>
  )
}
