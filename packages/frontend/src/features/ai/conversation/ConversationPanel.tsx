import type { ReactNode } from 'react'
import type { AiDockProps } from '@/layout/ai-dock-props'
import { ConversationFooter } from './ConversationFooter'
import { ConversationCopyDialog } from './ConversationCopyDialog'
import { ConversationSetup } from './ConversationSetup'
import { ConversationReaderArea } from './ConversationReaderArea'
import { ConversationToolsView } from './ConversationToolsView'
import { useConversationPanel } from './use-conversation-panel'

interface ConversationPanelProps extends AiDockProps {
  original: ReactNode
}

export function ConversationPanel(props: ConversationPanelProps) {
  const {
    chat,
    state,
    thread,
    profile,
    view,
    setView,
    tools,
    setTools,
    attach,
    setAttach,
    manualCopy,
    setManualCopy,
    following,
    scroll,
    labels,
    busy,
    reports,
    activeTurn,
    referenceTimes,
    owner,
    changeProfile,
    copy,
    submit,
    inspect,
    quote,
    retry,
  } = useConversationPanel(props)

  if (props.available === false) return <>{props.original}</>

  return (
    <section
      className="flex h-full min-w-0 flex-col overflow-hidden bg-background text-foreground"
      data-testid="ai-dock"
      data-conversation
    >
      <ConversationSetup
        t={chat}
        view={view}
        reportCount={reports.length}
        busy={busy}
        profiles={props.profiles}
        profile={profile}
        onView={setView}
        onTools={() => {
          thread.stop()
          setTools(true)
        }}
        onClear={() => thread.clear()}
        onClose={props.onClose}
        onProfileChange={changeProfile}
      />
      <ConversationReaderArea
        t={chat}
        view={view}
        turns={state.turns}
        reports={reports}
        activeTurn={activeTurn}
        owner={owner}
        busy={busy}
        labels={labels}
        liveProps={{
          hostId: props.hostId,
          sessionId: props.sshSessionId ?? null,
          hostLabel: props.hostLabel ?? null,
          readActive: props.readActiveSshTarget,
        }}
        scrollRef={scroll}
        following={following}
        onInspect={inspect}
        onCopy={text => void copy(text)}
        onQuote={id => quote(id)}
        onRetry={retry}
      />
      {tools && (
        <ConversationToolsView
          back={chat('back')}
          onBack={() => setTools(false)}
        >
          {props.original}
        </ConversationToolsView>
      )}
      <ConversationFooter
        t={chat}
        draft={state.draft}
        busy={busy}
        selectedText={attach ? props.selectedText : null}
        availableSelection={props.selectedText}
        references={referenceTimes}
        historyIncluded={!state.omitHistory}
        canIncludeHistory={
          state.omitHistory &&
          state.turns.some(
            turn => turn.status === 'done' && turn.answer.length > 0,
          )
        }
        preview={thread.preview(
          state.draft,
          attach ? props.selectedText : null,
        )}
        disabled={!profile}
        onDraft={value => thread.draft(value)}
        onSend={submit}
        onStop={() => thread.stop()}
        onInspect={inspect}
        onRemoveSelection={() => setAttach(false)}
        onAttachSelection={() => setAttach(true)}
        onIncludeHistory={() => thread.includeHistory()}
        onRemoveReferences={() => thread.removeRefs()}
        onRemoveHistory={() => thread.removeHistory()}
      />
      <ConversationCopyDialog
        t={chat}
        value={manualCopy}
        onClose={() => setManualCopy('')}
      />
    </section>
  )
}
