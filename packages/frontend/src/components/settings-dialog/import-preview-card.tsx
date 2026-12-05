import { Check, Merge, Replace, Upload, TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import type { ImportSecretsDiagnosis } from '@/service/sync'
import { ImportSecretsPanel } from './import-secrets-panel'
import type { ImportMode, ImportPreview } from './export-import-operations'

const ENTRIES = [
  ['hosts', 'settings.hosts'],
  ['groups', 'settings.groups'],
  ['snippets', 'settings.snippets'],
  ['snippetPackages', 'settings.snippetPackages'],
  ['sshKeys', 'settings.sshKeys'],
  ['workspaces', 'settings.workspaces'],
  ['knownHosts', 'settings.knownHosts'],
] as const

/**
 * The import preview: what the file holds, how it merges, and — when the file
 * carries plaintext — the decision that replaces the Import button.
 *
 * Its own component because that decision is a data outcome, not a confirmation,
 * and the surrounding panel should not be able to render an Import button that
 * bypasses it.
 */
export function ImportPreviewCard({
  importMode,
  preview,
  content,
  secrets,
  onModeChange,
  onReset,
  onImport,
  onMigrateSecrets,
  onDiscardSecrets,
  onCancelSecrets,
}: {
  importMode: ImportMode
  preview: ImportPreview
  content: string | null
  secrets: ImportSecretsDiagnosis | null
  onModeChange: (mode: ImportMode) => void
  onReset: () => void
  onImport: () => void
  onMigrateSecrets: () => void
  onDiscardSecrets: () => void
  onCancelSecrets: () => void
}) {
  const { t } = useTranslation()
  const [acknowledged, setAcknowledged] = useState(false)
  useEffect(() => {
    setAcknowledged(false)
  }, [preview])
  const conflictsBlockReplace =
    importMode === 'replace' && preview.conflicts.length > 0 && !acknowledged
  return (
    <div className="space-y-3 p-3 bg-muted rounded-lg">
      <p className="text-sm font-medium">{t('settings.importPreview')}</p>
      <ul className="text-sm text-muted-foreground space-y-1">
        {ENTRIES.map(
          ([key, label], index) =>
            (index < 3 || preview[key] > 0) && (
              <li key={key}>
                <Check className="size-3 inline mr-1 text-green-500" />
                {t(label, { count: preview[key] })}
              </li>
            ),
        )}
      </ul>
      <div className="space-y-2 pt-2">
        <Label className="text-xs">{t('settings.importMode')}</Label>
        <div className="flex gap-2">
          <Button
            variant={importMode === 'merge' ? 'default' : 'outline'}
            size="sm"
            onClick={() => onModeChange('merge')}
            className="flex-1"
          >
            <Merge className="size-3 mr-1" />
            {t('settings.merge')}
          </Button>
          <Button
            variant={importMode === 'replace' ? 'default' : 'outline'}
            size="sm"
            onClick={() => onModeChange('replace')}
            className="flex-1"
          >
            <Replace className="size-3 mr-1" />
            {t('settings.replace')}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {importMode === 'merge'
            ? t('settings.mergeDesc')
            : t('settings.replaceDesc')}
        </p>
      </div>
      {preview.conflicts.length > 0 && (
        <div className="space-y-2 rounded border border-warning/40 bg-warning/5 p-2">
          <p className="flex items-center gap-1 text-xs font-medium">
            <TriangleAlert className="size-3" />
            {t('settings.importConflicts', {
              count: preview.conflicts.length,
            })}
          </p>
          <ul className="space-y-1 text-xs text-muted-foreground">
            {preview.conflicts.slice(0, 5).map(conflict => (
              <li key={`${conflict.resource}:${conflict.id}`}>
                {conflict.name}: {conflict.localTarget} → {conflict.importedTarget}
              </li>
            ))}
          </ul>
          {importMode === 'replace' && (
            <div className="flex items-start gap-2 text-xs">
              <Checkbox
                id="import-conflict-acknowledge"
                checked={acknowledged}
                onCheckedChange={value => setAcknowledged(value === true)}
              />
              <Label
                htmlFor="import-conflict-acknowledge"
                className="text-xs leading-tight"
              >
                {t('settings.importConflictAcknowledge')}
              </Label>
            </div>
          )}
        </div>
      )}
      {secrets && !secrets.needsDecision && secrets.sourceCredentialRefs.length > 0 ? (
        <div
          className="rounded border border-warning/40 bg-warning/5 p-2 text-xs space-y-1"
          data-testid="import-source-credentials"
        >
          <p className="font-medium">
            {t('settings.importNeedsRebind', {
              count: secrets.sourceCredentialRefs.length,
            })}
          </p>
          <p className="text-muted-foreground">
            {t('settings.importNeedsRebindDesc')}
          </p>
        </div>
      ) : null}
      <div className="flex gap-2 pt-2">
        <Button variant="outline" size="sm" onClick={onReset} className="flex-1">
          {t('common.cancel')}
        </Button>
        <Button
          size="sm"
          onClick={onImport}
          data-testid="import-confirm"
          disabled={
            !content ||
            Boolean(secrets?.needsDecision) ||
            conflictsBlockReplace
          }
          className="flex-1"
        >
          <Upload className="size-3 mr-1" />
          {t('settings.import')}
        </Button>
      </div>
      {/* A file carrying plaintext cannot be imported by pressing Import: the
          choice is a data outcome, not a confirmation. */}
      {secrets?.needsDecision && (
        <ImportSecretsPanel
          diagnosis={secrets}
          onMigrate={onMigrateSecrets}
          onDiscard={onDiscardSecrets}
          onCancel={onCancelSecrets}
          busy={false}
        />
      )}
    </div>
  )
}
