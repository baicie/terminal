import { useCallback, useEffect, useRef, useState } from 'react'
import {
  deleteProviderInstance,
  listModelCatalog,
  listModelProfilesV2,
  listProviderInstances,
  type ModelDefinitionPublic,
  type ModelProfileV2Public,
  type ProviderInstancePublic,
} from '@/service/database/provider-core'

export type ProviderSettingsStatus = 'loading' | 'ready' | 'error'

export function useProviderSettings(
  onChanged: () => Promise<void> | void,
) {
  const [instances, setInstances] = useState<ProviderInstancePublic[]>([])
  const [catalogs, setCatalogs] = useState<
    Record<string, ModelDefinitionPublic[]>
  >({})
  const [profiles, setProfiles] = useState<ModelProfileV2Public[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selectedRef = useRef<string | null>(null)
  const [status, setStatus] =
    useState<ProviderSettingsStatus>('loading')
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<
    ProviderInstancePublic | 'new' | null
  >(null)
  const [deleteTarget, setDeleteTarget] =
    useState<ProviderInstancePublic | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(
    async (preferred: string | null, showLoading = false) => {
      if (showLoading) setStatus('loading')
      try {
        const nextInstances = await listProviderInstances()
        const pairs = await Promise.all(
          nextInstances.map(async instance => {
            const models = await listModelCatalog(instance.id)
            return [instance.id, models] as const
          }),
        )
        const nextProfiles = await listModelProfilesV2()
        const nextSelected =
          preferred && nextInstances.some(item => item.id === preferred)
            ? preferred
            : (nextInstances[0]?.id ?? null)
        setInstances(nextInstances)
        setCatalogs(Object.fromEntries(pairs))
        setProfiles(nextProfiles)
        selectedRef.current = nextSelected
        setSelectedId(nextSelected)
        setStatus('ready')
        setError(null)
      } catch (failure) {
        setError(
          failure instanceof Error ? failure.message : String(failure),
        )
        setStatus('error')
      }
    },
    [],
  )

  useEffect(() => {
    void load(null, true)
  }, [load])

  const changed = useCallback(async () => {
    await load(selectedRef.current)
    await onChanged()
  }, [load, onChanged])

  const savedInstance = useCallback(
    async (instanceId: string) => {
      setEditing(null)
      selectedRef.current = instanceId
      setSelectedId(instanceId)
      await load(instanceId)
      await onChanged()
    },
    [load, onChanged],
  )

  const removeInstance = useCallback(async () => {
    if (!deleteTarget) return
    setBusy(true)
    setDeleteError(null)
    try {
      await deleteProviderInstance(deleteTarget.id)
      const preferred =
        selectedRef.current === deleteTarget.id
          ? null
          : selectedRef.current
      setDeleteTarget(null)
      await load(preferred)
      await onChanged()
    } catch (failure) {
      setDeleteError(
        failure instanceof Error ? failure.message : String(failure),
      )
      setDeleteTarget(null)
    } finally {
      setBusy(false)
    }
  }, [deleteTarget, load, onChanged])

  const select = (instanceId: string) => {
    selectedRef.current = instanceId
    setSelectedId(instanceId)
    setEditing(null)
  }

  return {
    instances,
    catalogs,
    profiles,
    selectedId,
    status,
    error,
    editing,
    deleteTarget,
    deleteError,
    busy,
    load,
    changed,
    savedInstance,
    removeInstance,
    setEditing,
    setDeleteTarget,
    select,
  }
}
