import { toast } from '@/components/ui/sonner'

/** Clipboard first, a selectable dialog when the WebView refuses access. */
export async function copyConversationText(
  text: string,
  copied: string,
  fallback: (text: string) => void,
): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(copied)
  } catch {
    fallback(text)
  }
}
