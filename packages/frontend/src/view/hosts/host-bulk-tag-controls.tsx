import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { splitHostTags } from './use-host-management'

export function HostBulkTagControls({
  disabled,
  onAdd,
  onRemove,
}: {
  disabled: boolean
  onAdd: (tags: string[]) => Promise<void>
  onRemove: (tags: string[]) => Promise<void>
}) {
  const { t } = useTranslation()
  const [tagsToAdd, setTagsToAdd] = useState('')
  const [tagsToRemove, setTagsToRemove] = useState('')

  return (
    <>
      <div className="flex flex-col gap-1">
        <Label htmlFor="bulk-tags-add">{t('hosts.bulkAddTags')}</Label>
        <div className="flex gap-1">
          <Input
            id="bulk-tags-add"
            value={tagsToAdd}
            onChange={event => setTagsToAdd(event.target.value)}
            placeholder={t('hosts.bulkTagsPlaceholder')}
            className="w-44"
          />
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || splitHostTags(tagsToAdd).length === 0}
            onClick={() => {
              void onAdd(splitHostTags(tagsToAdd))
              setTagsToAdd('')
            }}
          >
            {t('hosts.bulkAdd')}
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <Label htmlFor="bulk-tags-remove">{t('hosts.bulkRemoveTags')}</Label>
        <div className="flex gap-1">
          <Input
            id="bulk-tags-remove"
            value={tagsToRemove}
            onChange={event => setTagsToRemove(event.target.value)}
            placeholder={t('hosts.bulkTagsPlaceholder')}
            className="w-44"
          />
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || splitHostTags(tagsToRemove).length === 0}
            onClick={() => {
              void onRemove(splitHostTags(tagsToRemove))
              setTagsToRemove('')
            }}
          >
            {t('hosts.bulkRemove')}
          </Button>
        </div>
      </div>
    </>
  )
}
