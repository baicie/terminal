import type { ResourceLabels } from './server-resource'

export function labelsFor(t: (key: string) => string): ResourceLabels {
  return {
    title: t('genui.resource.title'),
    memory: t('inspector.memory'),
    disk: t('inspector.disk'),
    cpu: t('inspector.cpu'),
    load1: t('genui.resource.load1'),
    memoryDetail: t('genui.resource.memoryDetail'),
    diskDetail: t('genui.resource.diskDetail'),
    uptime: t('inspector.uptime'),
    observedAt: t('genui.resource.observedAt'),
    source: t('inspector.source'),
    refresh: t('common.refresh'),
    loading: t('genui.resource.loading'),
    refreshing: t('genui.resource.refreshing'),
    ready: t('genui.resource.ready'),
    stale: t('genui.resource.stale'),
    notCollected: t('genui.resource.notCollected'),
    failure: t('genui.resource.failure'),
  }
}
