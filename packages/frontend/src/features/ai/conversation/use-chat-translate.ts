import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { ChatTranslate } from './locale'

export function useChatTranslate(): ChatTranslate {
  const { t } = useTranslation()
  return useMemo(
    () =>
      ((key, values) =>
        t(`ai.chat.${key}`, values)) as ChatTranslate,
    [t],
  )
}
