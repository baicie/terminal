/**
 * DDQ16 — the two reconnect numbers, as controls a user can actually reach.
 *
 * ## What the audit found
 *
 * `reconnectBaseDelayMs` and `reconnectMaxAttempts` were read at startup and applied to
 * the session manager, and **nothing in the product ever wrote them**. They existed as a
 * TypeScript interface, a row in a JSON settings blob, and a startup `apply()` — the
 * whole consumer chain was real and the producer did not exist. DDQ16's three steps
 * ("GUI 修改 / 单例策略生效 / 重启保持") therefore had no first step, so the other two
 * could not be demonstrated at all.
 *
 * ## Why "absent" is a first-class state in this control
 *
 * The stored semantics are "absent means the shipped default" — deliberately, so a later
 * change to the default reaches existing profiles. A control that always writes a number
 * would freeze today's 500 ms into every profile the first time the page is saved, which
 * is exactly what the storage comment says must not happen. So an empty field writes
 * `undefined` (the key is removed, see `reconnectSettingsPatch`) and the placeholder
 * shows the default.
 *
 * ## Why the value applies on save rather than on edit
 *
 * Theme and extensions apply immediately because they are visible on the same screen.
 * A reconnect policy is not: applying each keystroke would mean typing "1" on the way to
 * "10" replaced the live policy with a 1 ms backoff. The settings page's Save button is
 * the moment the user means, and `settings/index.tsx` applies the policy there.
 */

import type { AppSettings } from '@/service/database'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import {
  DEFAULT_RECONNECT_BASE_DELAY_MS,
  DEFAULT_RECONNECT_MAX_ATTEMPTS,
  parseReconnectField,
  reconnectSettingsPatch,
} from './reconnect-settings-patch'

interface ReconnectSettingsProps {
  settings: AppSettings
  onChange: (patch: Partial<AppSettings>) => void
}

/**
 * One numeric row.
 *
 * `type="number"` is not used: it renders browser spinner arrows with per-platform
 * behaviour, and Safari's stepper steps by 1 regardless of the value the field holds —
 * useless for a millisecond delay. A text input with `inputMode="numeric"` gives the
 * same keyboard on mobile without the platform quirks.
 */
const ReconnectField: React.FC<{
  id: string
  label: string
  value: number | undefined
  placeholder: number
  onValue: (value: number | undefined) => void
  rendered: string
}> = ({ id, label, value, placeholder, onValue, rendered }) => (
  <div className="flex items-start justify-between gap-4">
    <div className="flex-1 min-w-0">
      <Label htmlFor={id}>{label}</Label>
      <p className="text-xs text-muted-foreground">{rendered}</p>
    </div>
    <Input
      id={id}
      data-testid={id}
      inputMode="numeric"
      className="w-28"
      value={value === undefined ? '' : String(value)}
      placeholder={String(placeholder)}
      onChange={event => onValue(parseReconnectField(event.target.value))}
    />
  </div>
)

export const ReconnectSettings: React.FC<ReconnectSettingsProps> = ({
  settings,
  onChange,
}) => {
  const { t } = useTranslation()
  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-medium">{t('settings.reconnect')}</h3>
        <p className="text-xs text-muted-foreground">
          {t('settings.reconnectDesc')}
        </p>
      </div>
      <ReconnectField
        id="reconnectMaxAttempts"
        label={t('settings.reconnectMaxAttempts')}
        rendered={t('settings.reconnectMaxAttemptsDesc', {
          count: DEFAULT_RECONNECT_MAX_ATTEMPTS,
        })}
        value={settings.reconnectMaxAttempts}
        placeholder={DEFAULT_RECONNECT_MAX_ATTEMPTS}
        onValue={value =>
          onChange(
            reconnectSettingsPatch('reconnectMaxAttempts', value) as Partial<AppSettings>,
          )
        }
      />
      <Separator />
      <ReconnectField
        id="reconnectBaseDelayMs"
        label={t('settings.reconnectBaseDelayMs')}
        rendered={t('settings.reconnectBaseDelayMsDesc', {
          count: DEFAULT_RECONNECT_BASE_DELAY_MS,
        })}
        value={settings.reconnectBaseDelayMs}
        placeholder={DEFAULT_RECONNECT_BASE_DELAY_MS}
        onValue={value =>
          onChange(
            reconnectSettingsPatch('reconnectBaseDelayMs', value) as Partial<AppSettings>,
          )
        }
      />
    </div>
  )
}
