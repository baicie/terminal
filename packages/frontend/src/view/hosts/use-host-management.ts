import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Host } from '@/types'
import { toast } from '@/components/ui/sonner'
import { useHostStore } from '@/store/host'

export interface BulkFailure {
  id: string
  name: string
  reason: string
}

export interface BulkOperationResult {
  succeeded: string[]
  failed: BulkFailure[]
}

export function splitHostTags(value: string): string[] {
  return value
    .split(',')
    .map(tag => tag.trim())
    .filter(Boolean)
}

/**
 * Filter by group and search without ever collapsing same-display-name hosts.
 * The result keeps the original `Host` values, so every downstream key is an id.
 */
export function filterManagedHosts(
  hosts: readonly Host[],
  searchQuery: string,
  groupFilter: string,
): Host[] {
  const query = searchQuery.trim().toLowerCase()
  return hosts.filter(host => {
    const inGroup =
      groupFilter === 'all' ||
      (groupFilter === 'ungrouped'
        ? !host.groupId
        : host.groupId === groupFilter)
    if (!inGroup) return false
    if (!query) return true
    return (
      host.name.toLowerCase().includes(query) ||
      host.hostname.toLowerCase().includes(query)
    )
  })
}

/** Merge tags per host: trim, drop empties, dedupe. */
export function mergeHostTags(
  existing: readonly string[] | undefined,
  added: readonly string[],
): string[] {
  const tags = new Set<string>()
  for (const tag of existing ?? []) {
    const trimmed = tag.trim()
    if (trimmed) tags.add(trimmed)
  }
  for (const tag of added) {
    const trimmed = tag.trim()
    if (trimmed) tags.add(trimmed)
  }
  return [...tags]
}

/** Remove only the named tags; neighbours and order are kept. */
export function removeHostTags(
  existing: readonly string[] | undefined,
  removed: readonly string[],
): string[] {
  const drop = new Set(removed.map(tag => tag.trim()).filter(Boolean))
  return (existing ?? []).filter(tag => !drop.has(tag))
}

/**
 * Run one write per selected host, preserving the ones that failed.
 *
 * All settled rather than fail-fast: one locked row or permission denial must not
 * cancel the remaining rows, and the caller needs the exact IDs to keep selected.
 */
export async function runHostBulkOperation(
  hosts: readonly Host[],
  operation: (host: Host) => Promise<void>,
): Promise<BulkOperationResult> {
  const results = await Promise.allSettled(hosts.map(operation))
  const succeeded: string[] = []
  const failed: BulkFailure[] = []
  results.forEach((result, index) => {
    const host = hosts[index]
    if (!host) return
    if (result.status === 'fulfilled') {
      succeeded.push(host.id)
      return
    }
    failed.push({
      id: host.id,
      name: host.name,
      reason:
        result.reason instanceof Error
          ? result.reason.message
          : String(result.reason),
    })
  })
  return { succeeded, failed }
}

export function useHostManagement(hosts: readonly Host[]) {
  const { t } = useTranslation()
  const updateHost = useHostStore(state => state.updateHost)
  const deleteHost = useHostStore(state => state.deleteHost)
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [previewHostId, setPreviewHostId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const selectedHosts = useMemo(
    () => hosts.filter(host => selectedIds.has(host.id)),
    [hosts, selectedIds],
  )
  const previewHost = useMemo(
    () => hosts.find(host => host.id === previewHostId) ?? null,
    [hosts, previewHostId],
  )

  const exitSelection = useCallback(() => {
    setSelectionMode(false)
    setSelectedIds(new Set())
  }, [])

  const toggleSelectionMode = useCallback(() => {
    setSelectionMode(current => {
      if (current) setSelectedIds(new Set())
      return !current
    })
  }, [])

  const toggleSelected = useCallback((hostId: string) => {
    setSelectedIds(current => {
      const next = new Set(current)
      if (next.has(hostId)) next.delete(hostId)
      else next.add(hostId)
      return next
    })
  }, [])

  const selectAll = useCallback(() => {
    setSelectedIds(new Set(hosts.map(host => host.id)))
  }, [hosts])

  const run = useCallback(
    async (operation: (host: Host) => Promise<void>, successKey: string) => {
      if (selectedHosts.length === 0) return
      setBusy(true)
      try {
        const result = await runHostBulkOperation(selectedHosts, operation)
        if (result.failed.length > 0) {
          setSelectedIds(new Set(result.failed.map(failure => failure.id)))
          setSelectionMode(true)
          toast.error(
            t('hosts.bulkPartial', {
              failed: result.failed.length,
              total: selectedHosts.length,
            }),
            {
              description: result.failed
                .slice(0, 3)
                .map(failure => failure.name)
                .join(', '),
            },
          )
          return
        }
        toast.success(t(successKey, { count: result.succeeded.length }))
        exitSelection()
      } finally {
        setBusy(false)
      }
    },
    [exitSelection, selectedHosts, t],
  )

  return {
    selectionMode,
    selectedIds,
    selectedHosts,
    previewHost,
    busy,
    toggleSelectionMode,
    toggleSelected,
    selectAll,
    clearSelection: () => setSelectedIds(new Set()),
    exitSelection,
    setPreviewHost: (host: Host | null) => setPreviewHostId(host?.id ?? null),
    addTags: (tags: string[]) =>
      run(
        host => updateHost(host.id, { tags: mergeHostTags(host.tags, tags) }),
        'hosts.bulkTagsAdded',
      ),
    removeTags: (tags: string[]) =>
      run(
        host => updateHost(host.id, { tags: removeHostTags(host.tags, tags) }),
        'hosts.bulkTagsRemoved',
      ),
    moveToGroup: (groupId: string | null) =>
      run(
        host => updateHost(host.id, { groupId: groupId ?? undefined }),
        'hosts.bulkMoved',
      ),
    deleteSelected: () => run(host => deleteHost(host.id), 'hosts.bulkDeleted'),
  }
}
