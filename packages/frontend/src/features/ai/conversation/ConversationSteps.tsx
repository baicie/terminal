import type { ChatTranslate } from './locale'
import { conversationSteps } from './conversation-steps'
import type { ConversationTurn } from './types'

export function ConversationSteps({
  turn,
  t,
}: {
  turn: ConversationTurn
  t: ChatTranslate
}) {
  const steps = conversationSteps(turn)
  if (steps.length <= 1) return null
  return (
    <ol className="space-y-0.5" data-testid="ai-steps">
      {steps.map(step => (
        <li
          key={step.id}
          className="flex min-w-0 items-baseline gap-1 text-[10px]"
          data-step-kind={step.kind}
          data-step-status={step.status}
        >
          <span
            className="size-1.5 shrink-0 rounded-full bg-muted-foreground/60"
            aria-hidden="true"
          />
          <span className="shrink-0 text-muted-foreground">
            {t(step.labelKey)}
          </span>
          <span className="truncate text-foreground">
            {step.detail ?? t(step.statusKey)}
          </span>
          {step.detail ? (
            <span className="shrink-0 text-muted-foreground">
              · {t(step.statusKey)}
            </span>
          ) : null}
        </li>
      ))}
    </ol>
  )
}
