import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { Group, Host } from '@/types'
import { HostBulkTagControls } from './host-bulk-tag-controls'

interface HostBulkActionsProps {
  selectedHosts: readonly Host[]
  groups: readonly Group[]
  busy: boolean
  onSelectAll: () => void
  onClearSelection: () => void
  onAddTags: (tags: string[]) => Promise<void>
  onRemoveTags: (tags: string[]) => Promise<void>
  onMoveToGroup: (groupId: string | null) => Promise<void>
  onDelete: () => Promise<void>
}

/**
 * The selected-host action bar.
 *
 * Every operation is explicit and per-row: the hook settles all rows and keeps the
 * failures selected, so a permission denial or locked row never makes the others
 * disappear. Deletion lists the names before anything is removed.
 */
export function HostBulkActions({
  selectedHosts,
  groups,
  busy,
  onSelectAll,
  onClearSelection,
  onAddTags,
  onRemoveTags,
  onMoveToGroup,
  onDelete,
}: HostBulkActionsProps) {
  const { t } = useTranslation()
  const [groupTarget, setGroupTarget] = useState('none')
  const count = selectedHosts.length
  const disabled = busy || count === 0
  const names = selectedHosts.map(host => host.name)
  const preview = names.slice(0, 5).join(', ')

  return (
    <div
      className="flex flex-wrap items-end gap-3 rounded-lg border border-border/60 bg-secondary/30 p-3"
      data-testid="host-bulk-actions"
    >
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">
          {t('hosts.bulkSelected', { count })}
        </span>
        <div className="flex gap-1">
          <Button
            size="sm"
            variant="ghost"
            onClick={onSelectAll}
            disabled={busy}
          >
            {t('hosts.bulkSelectAll')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={onClearSelection}
            disabled={busy || count === 0}
          >
            {t('hosts.bulkClear')}
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <Label htmlFor="bulk-group">{t('hosts.bulkMoveToGroup')}</Label>
        <div className="flex gap-1">
          <Select value={groupTarget} onValueChange={setGroupTarget}>
            <SelectTrigger id="bulk-group" className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{t('hosts.ungrouped')}</SelectItem>
              {groups.map(group => (
                <SelectItem key={group.id} value={group.id}>
                  {group.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() =>
              void onMoveToGroup(groupTarget === 'none' ? null : groupTarget)
            }
          >
            {t('hosts.bulkMove')}
          </Button>
        </div>
      </div>

      <HostBulkTagControls
        disabled={disabled}
        onAdd={onAddTags}
        onRemove={onRemoveTags}
      />

      <div className="flex-1" />

      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button
            size="sm"
            variant="destructive"
            disabled={disabled}
            data-testid="host-bulk-delete"
          >
            <Trash2 data-icon="inline-start" />
            {t('hosts.bulkDelete')}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('hosts.bulkDeleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('hosts.bulkDeleteConfirm', {
                count,
                names: names.length > 5 ? `${preview}…` : preview,
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void onDelete()}>
              {t('hosts.bulkDelete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
