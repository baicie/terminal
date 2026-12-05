import { readTextFile } from '@tauri-apps/plugin-fs'
import { diagnoseImport, previewImportData } from '@/service/sync'
import type { ImportSecretsDiagnosis } from '@/service/sync'
import { getHosts, getSSHKeys } from '@/service/database'

export {
  importDataFromFile as importExportData,
  importWithSecretPolicy,
} from '@/service/sync'

export type ImportMode = 'merge' | 'replace'
export type ImportPreview = {
  hosts: number
  groups: number
  snippets: number
  snippetPackages: number
  workspaces: number
  sshKeys: number
  knownHosts: number
  conflicts: ImportConflict[]
}

export interface ImportConflict {
  resource: 'host' | 'sshKey'
  id: string
  name: string
  localTarget: string
  importedTarget: string
}

export interface ImportFileSelection {
  content: string
  preview: ImportPreview
  /** What the file's plaintext credentials require, decided before any write. */
  secrets: ImportSecretsDiagnosis
}

export function findImportConflicts(
  data: {
    hosts: unknown[]
    sshKeys: unknown[]
  },
  localHosts: ReadonlyArray<{
    id: string
    name: string
    hostname: string
    port: number
    username: string
  }>,
  localKeys: ReadonlyArray<{
    id: string
    name: string
    key_type: string | null
    public_key: string | null
  }>,
): ImportConflict[] {
  const localHostsById = new Map(localHosts.map(host => [host.id, host]))
  const localKeysById = new Map(localKeys.map(key => [key.id, key]))
  const conflicts: ImportConflict[] = []
  const text = (value: unknown) => (typeof value === 'string' ? value : '')
  const target = (username: string, hostname: string, port: unknown) =>
    `${username}@${hostname}:${port ?? ''}`
  for (const raw of data.hosts) {
    const row = raw as Record<string, unknown>
    const local = localHostsById.get(text(row.id))
    // Empty hostname is ignored by the backend's identity check too. Flagging
    // it here would make the preview demand an acknowledgement for a row the
    // import will not treat as a target change.
    if (!local || text(row.hostname).length === 0) continue
    const importedTarget = target(
      text(row.username),
      text(row.hostname),
      row.port,
    )
    const localTarget = target(local.username, local.hostname, local.port)
    if (importedTarget !== localTarget) {
      conflicts.push({
        resource: 'host',
        id: local.id,
        name: text(row.name) || local.name,
        localTarget,
        importedTarget,
      })
    }
  }
  for (const raw of data.sshKeys) {
    const row = raw as Record<string, unknown>
    const local = localKeysById.get(text(row.id))
    if (!local) continue
    const importedPublic = text(row.public_key)
    if (
      importedPublic.length > 0 &&
      (local.public_key ?? '').length > 0 &&
      importedPublic !== local.public_key
    ) {
      conflicts.push({
        resource: 'sshKey',
        id: local.id,
        name: text(row.name) || local.name,
        localTarget: local.key_type ?? 'stored key',
        importedTarget: text(row.key_type) || 'imported key',
      })
    }
  }
  return conflicts
}

export async function selectImportFile(): Promise<ImportFileSelection | null> {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const selected = await open({
    multiple: false,
    filters: [
      { name: 'JSON Files', extensions: ['json'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  })
  if (!selected) return null
  const content = await readTextFile(selected as string)
  const data = previewImportData(content)
  if (!data) throw new Error('Invalid export file format')
  const [localHosts, localKeys] = await Promise.all([getHosts(), getSSHKeys()])
  const conflicts = findImportConflicts(data, localHosts, localKeys)
  return {
    content,
    preview: {
      hosts: data.hosts?.length || 0,
      groups: data.groups?.length || 0,
      snippets: data.snippets?.length || 0,
      snippetPackages: data.snippetPackages?.length || 0,
      workspaces: data.workspaces?.length || 0,
      sshKeys: data.sshKeys?.length || 0,
      knownHosts: data.knownHosts?.length || 0,
      conflicts,
    },
    // Computed from the parsed file, so the prompt is decided before a single row
    // is written. Nothing here reads a value out; the diagnosis is ids and kinds.
    secrets: diagnoseImport(data),
  }
}
