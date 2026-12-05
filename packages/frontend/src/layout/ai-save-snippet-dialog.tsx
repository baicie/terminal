/**
 * The explicit save step for a generated command.
 *
 * The model's answer is text; this dialog is the only place it can become a stored
 * Snippet, and only after the user names it and presses Save. Nothing here writes a
 * shell, and a failed write keeps the text on screen.
 */

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { saveDraftAsSnippet } from '@/features/extensions/snippet-draft-save'

interface AiSaveSnippetDialogProps {
  open: boolean
  text: string
  onOpenChange(open: boolean): void
  onSaved(): void
}

export function AiSaveSnippetDialog({
  open,
  text,
  onOpenChange,
  onSaved,
}: AiSaveSnippetDialogProps) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setName('')
    setFailure(null)
    setBusy(false)
  }, [open])

  const save = async () => {
    if (busy) return
    setBusy(true)
    setFailure(null)
    const result = await saveDraftAsSnippet({ text, name })
    setBusy(false)
    if (!result.ok) {
      setFailure(result.message)
      return
    }
    onSaved()
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="ai-save-snippet-dialog">
        <DialogHeader>
          <DialogTitle>{t('ai.saveSnippetTitle')}</DialogTitle>
          <DialogDescription>
            {t('ai.saveSnippetDescription')}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1">
          <Label htmlFor="ai-snippet-name">{t('ai.snippetName')}</Label>
          <Input
            id="ai-snippet-name"
            value={name}
            placeholder={t('ai.snippetNamePlaceholder')}
            onChange={event => {
              setName(event.target.value)
              setFailure(null)
            }}
            onKeyDown={event => {
              // IME composition Enter commits the candidate, not the dialog.
              if (
                event.key === 'Enter' &&
                !event.nativeEvent.isComposing &&
                event.keyCode !== 229
              ) {
                void save()
              }
            }}
          />
        </div>
        {failure && (
          <p className="text-sm text-destructive" role="alert">
            {failure}
          </p>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void save()} disabled={busy}>
            {t('ai.saveSnippet')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
