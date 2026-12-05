import type { Host } from '@/types'
import { IdentityFileNotice } from './identity-file-notice'

/**
 * An imported host whose config named a key file cannot connect until the key
 * is bound. Showing that here is the difference between a host that looks
 * configured and one the user can actually fix.
 */
export function HostDialogIdentityNotice({ host }: { host?: Host | null }) {
  if (host?.identityFilePath === undefined) return null
  return (
    <IdentityFileNotice
      path={host.identityFilePath}
      onFocusKeyField={() => {
        // `scrollIntoView` and `focus` are both optional here: the point is to
        // put the cursor in the key field, and a runtime without them (jsdom,
        // or an embedder with a reduced DOM) must not throw from an advisory
        // button.
        const field = document.getElementById('privateKey') as
          | HTMLTextAreaElement
          | HTMLInputElement
          | null
        if (field === null) return
        field.scrollIntoView?.({ block: 'center' })
        field.focus?.()
      }}
    />
  )
}
