import type { DiagnosticLabels } from './diagnostic-surface'

export function labelsForDiagnostics(
  t: (key: string) => string,
): DiagnosticLabels {
  return {
    title: t('genui.diagnostics.title'),
    processTitle: t('genui.diagnostics.processTitle'),
    logTitle: t('genui.diagnostics.logTitle'),
    pid: t('genui.diagnostics.pid'),
    name: t('genui.diagnostics.name'),
    cpu: t('genui.diagnostics.cpu'),
    memory: t('genui.diagnostics.memory'),
    state: t('genui.diagnostics.state'),
    observedAt: t('genui.resource.observedAt'),
    source: t('inspector.source'),
    refresh: t('common.refresh'),
    loading: t('genui.resource.loading'),
    refreshing: t('genui.resource.refreshing'),
    ready: t('genui.resource.ready'),
    failure: t('genui.resource.failure'),
    empty: t('genui.diagnostics.empty'),
    truncated: t('genui.diagnostics.truncated'),
    notCollected: t('genui.resource.notCollected'),
    unique: t('genui.diagnostics.unique'),
  }
}
