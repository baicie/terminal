import type { ReactNode } from 'react'

/** Keeps the original tools mounted while the conversation stays above them. */
export function ConversationToolsView({
  back,
  onBack,
  children,
}: {
  back: string
  onBack(): void
  children: ReactNode
}) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto border-t p-2">
      <button
        type="button"
        className="mb-2 w-fit rounded border px-2 py-1 text-xs"
        onClick={onBack}
      >
        {back}
      </button>
      {children}
    </div>
  )
}
