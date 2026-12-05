import {
  AlertCircle,
  Check,
  Download,
  RefreshCw,
  Shield,
  Upload,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import type { ImportSecretsDiagnosis } from '@/service/sync'
import type { ImportReport } from '@/service/sync-import'
import { NeedsRebindPanel } from './import-secrets-panel'
import { ImportPreviewCard } from './import-preview-card'
import type { ImportMode, ImportPreview } from './export-import-operations'

export function ExportImportContent({
  exporting,
  importMode,
  preview,
  content,
  step,
  errorMessage,
  secrets,
  needsRebind,
  report,
  onExport,
  onSelect,
  onModeChange,
  onReset,
  onImport,
  onMigrateSecrets,
  onDiscardSecrets,
  onCancelSecrets,
  onClose,
}: {
  exporting: boolean
  importMode: ImportMode
  preview: ImportPreview | null
  content: string | null
  step: string
  errorMessage: string | null
  secrets: ImportSecretsDiagnosis | null
  needsRebind: ImportSecretsDiagnosis['sourceCredentialRefs']
  report: ImportReport | null
  onExport: () => void
  onSelect: () => void
  onModeChange: (mode: ImportMode) => void
  onReset: () => void
  onImport: () => void
  onMigrateSecrets: () => void
  onDiscardSecrets: () => void
  onCancelSecrets: () => void
  onClose?: () => void
}) {
  const { t } = useTranslation()
  const hasReportCounts =
    report !== null &&
    ((report.preservedCredentials ?? 0) > 0 ||
      report.clearedReferences > 0 ||
      report.reboundCredentials > 0)
  return (
    <div className="space-y-3">
      <h4 className="text-sm font-medium flex items-center gap-2">
        <Shield className="size-4" />
        {t('settings.localExportImport')}
      </h4>
      <p className="text-sm text-muted-foreground">
        {t('settings.exportImportDesc')}
      </p>
      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">
          {t('settings.exportDesc')}
        </p>
        <Button
          variant="outline"
          onClick={onExport}
          disabled={exporting}
          className="w-full"
        >
          {exporting ? (
            <>
              <RefreshCw className="size-4 mr-2 animate-spin" />
              {t('settings.exporting')}
            </>
          ) : (
            <>
              <Download className="size-4 mr-2" />
              {t('settings.exportJson')}
            </>
          )}
        </Button>
      </div>
      <Separator />
      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">
          {t('settings.importFromFileDesc')}
        </p>
        {step === 'idle' && (
          <Button variant="outline" onClick={onSelect} className="w-full">
            <Upload className="size-4 mr-2" />
            {t('settings.selectImportFile')}
          </Button>
        )}
        {step === 'preview' && preview && (
          <ImportPreviewCard
            importMode={importMode}
            preview={preview}
            content={content}
            secrets={secrets}
            onModeChange={onModeChange}
            onReset={onReset}
            onImport={onImport}
            onMigrateSecrets={onMigrateSecrets}
            onDiscardSecrets={onDiscardSecrets}
            onCancelSecrets={onCancelSecrets}
          />
        )}
        {step === 'importing' && (
          <div className="text-center py-4">
            <RefreshCw className="size-6 mx-auto animate-spin text-primary" />
            <p className="mt-2 text-sm">{t('settings.importing')}</p>
          </div>
        )}
        {step === 'success' && (
          <div className="space-y-3 py-2">
            <div className="text-center">
              <div className="size-8 mx-auto rounded-full bg-green-100 flex items-center justify-center">
                <Check className="size-5 text-green-600" />
              </div>
              <p className="mt-2 text-sm">{t('settings.importSuccess')}</p>
            </div>
            {report && hasReportCounts ? (
              <div
                className="rounded-md border p-3 text-xs space-y-1"
                data-testid="import-report-counts"
              >
                {report.preservedCredentials ? (
                  <p>
                    {t('settings.importPreservedReferences', {
                      count: report.preservedCredentials,
                    })}
                  </p>
                ) : null}
                {report.clearedReferences > 0 ? (
                  <p className="text-destructive">
                    {t('settings.importClearedReferences', {
                      count: report.clearedReferences,
                    })}
                  </p>
                ) : null}
                {report.reboundCredentials > 0 ? (
                  <p>
                    {t('settings.importReboundCredentials', {
                      count: report.reboundCredentials,
                    })}
                  </p>
                ) : null}
              </div>
            ) : null}
            <NeedsRebindPanel rows={needsRebind} />
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={onReset} className="flex-1">
                {t('settings.importData')}
              </Button>
              {onClose && (
                <Button size="sm" onClick={onClose} className="flex-1">
                  {t('common.close')}
                </Button>
              )}
            </div>
          </div>
        )}
        {step === 'error' && (
          <div className="space-y-2">
            <div className="p-3 bg-destructive/10 rounded-lg flex items-start gap-2">
              <AlertCircle className="size-4 text-destructive shrink-0 mt-0.5" />
              <p className="text-sm text-destructive">{errorMessage}</p>
            </div>
            <Button variant="outline" onClick={onReset} className="w-full">
              {t('settings.tryAgain')}
            </Button>
          </div>
        )}
      </div>
      <div className="p-3 bg-muted/50 rounded-lg flex items-start gap-2">
        <Shield className="size-4 text-muted-foreground shrink-0 mt-0.5" />
        <p className="text-xs text-muted-foreground">
          Data is exported as plain JSON. Sensitive information like passwords
          may be included. Keep your export files secure.
        </p>
      </div>
    </div>
  )
}
