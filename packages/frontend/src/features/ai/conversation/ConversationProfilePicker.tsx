import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { ModelProfilePublic } from '../model-profile'
import type { ChatTranslate } from './locale'

interface ConversationProfilePickerProps {
  t: ChatTranslate
  profiles: readonly ModelProfilePublic[]
  profileId: string
  profile: ModelProfilePublic | null
  issue: string | null
  onProfileChange(id: string): void
}

export function ConversationProfilePicker({
  t,
  profiles,
  profileId,
  profile,
  issue,
  onProfileChange,
}: ConversationProfilePickerProps) {
  if (profiles.length === 0) {
    return <NoProfile t={t} />
  }
  return (
    <div className="space-y-0.5 border-b px-2 py-1.5">
      <div className="flex min-w-0 items-center gap-1">
        <span className="shrink-0 text-[10px] text-muted-foreground">
          {t('profile')}
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="sm"
              variant="outline"
              className="h-6 min-w-0 max-w-[70%] truncate px-1.5 text-[10px]"
            >
              {profile?.name ?? profiles[0]?.name}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {profiles.map(candidate => (
              <DropdownMenuItem
                key={candidate.id}
                onSelect={() => onProfileChange(candidate.id)}
              >
                {candidate.id === profileId ? '✓ ' : ''}
                {candidate.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {profile && (
        <p
          className="break-all text-[9px] text-muted-foreground"
          title={profile.endpoint}
        >
          {t('endpoint')}: {profile.provider} · {profile.modelId} ·{' '}
          {profile.endpoint}
          {profile.reasoningEffort
            ? ` · ${t('reasoning')}: ${profile.reasoningEffort}`
            : ''}
        </p>
      )}
      {issue && <p className="text-[10px] text-destructive">{issue}</p>}
    </div>
  )
}

function NoProfile({ t }: { t: ChatTranslate }) {
  const navigate = useNavigate()
  return (
    <div className="flex items-center gap-2 border-b px-2 py-1.5 text-[10px]">
      <span className="min-w-0 flex-1 text-muted-foreground">
        {t('noProfile')}
      </span>
      <Button
        size="sm"
        variant="outline"
        className="h-6 px-1.5 text-[10px]"
        onClick={() => navigate('/settings')}
      >
        {t('settings')}
      </Button>
    </div>
  )
}
