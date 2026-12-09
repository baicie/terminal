import type { ModelProfilePublic } from '../model-profile'
import { profileProblem } from '../model-profile'
import { ConversationHeader } from './ConversationHeader'
import { ConversationProfilePicker } from './ConversationProfilePicker'
import type { ChatTranslate } from './locale'

interface ConversationSetupProps {
  t: ChatTranslate
  view: 'chat' | 'reports'
  reportCount: number
  busy: boolean
  profiles: readonly ModelProfilePublic[]
  profile: ModelProfilePublic | null
  onView(view: 'chat' | 'reports'): void
  onTools(): void
  onClear(): void
  onClose(): void
  onProfileChange(id: string): void
}

/** Header, view switch and destination picker in one stable block. */
export function ConversationSetup({
  t,
  view,
  reportCount,
  busy,
  profiles,
  profile,
  onView,
  onTools,
  onClear,
  onClose,
  onProfileChange,
}: ConversationSetupProps) {
  return (
    <>
      <ConversationHeader
        t={t}
        view={view}
        reportCount={reportCount}
        busy={busy}
        onView={onView}
        onTools={onTools}
        onClear={onClear}
        onClose={onClose}
      />
      <ConversationProfilePicker
        t={t}
        profiles={profiles}
        profileId={profile?.id ?? ''}
        profile={profile}
        issue={profile ? profileProblem(profile) : t('noProfile')}
        onProfileChange={onProfileChange}
      />
    </>
  )
}
