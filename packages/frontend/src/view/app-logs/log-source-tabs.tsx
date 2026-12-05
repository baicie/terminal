import { useTranslation } from 'react-i18next'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

export type LogSourceView =
  | 'all'
  | 'connection'
  | 'transfer'
  | 'app'
  | 'session'

const SOURCES = [
  { value: 'all', label: 'logs.sourceAll' },
  { value: 'connection', label: 'logs.sourceConnection' },
  { value: 'transfer', label: 'logs.sourceTransfer' },
  { value: 'app', label: 'logs.sourceApp' },
  { value: 'session', label: 'logs.sourceSession' },
] as const satisfies readonly { value: LogSourceView; label: string }[]

interface LogSourceTabsProps {
  value: LogSourceView
  onValueChange: (value: LogSourceView) => void
}

export function LogSourceTabs({ value, onValueChange }: LogSourceTabsProps) {
  const { t } = useTranslation()

  return (
    <Tabs
      value={value}
      onValueChange={next => onValueChange(next as LogSourceView)}
    >
      <TabsList variant="line">
        {SOURCES.map(source => (
          <TabsTrigger key={source.value} value={source.value}>
            {t(source.label)}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}
