import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import type { ChatTranslate } from './locale'

export function ConversationCopyDialog({
  t,
  value,
  onClose,
}: {
  t: ChatTranslate
  value: string
  onClose(): void
}) {
  return (
    <Dialog open={value !== ''} onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{t('copy')}</DialogTitle>
        <DialogDescription>{t('manual')}</DialogDescription>
        <Textarea
          readOnly
          aria-label={t('copy')}
          value={value}
          onFocus={event => event.currentTarget.select()}
        />
      </DialogContent>
    </Dialog>
  )
}
