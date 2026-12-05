// RC TASK 04 — the restore panel has to be able to fail, and must not hide a dead backup.
//
// ## What these cases are for
//
// The restore path was already integration-tested when this panel was written: verify,
// stage, swap, journal, roll back. What was missing was a caller. A UI that renders over
// working code and never invokes it is the same defect one layer up, so the assertions
// here are on the **invoke** — which command, with which argument, in which order.
//
// The one case worth reading twice is the unusable backup: it must be **listed** with its
// reason, not filtered out. A user relying on a backup that no longer verifies needs to see
// that, and a hidden entry reads as "you have no backups" when the truth is worse.

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/locales/en'
import { RestoreBackupPanel } from './restore-backup-panel'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn<(command: string, args?: unknown) => Promise<unknown>>(),
  forget: vi.fn(),
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))
vi.mock('@/service/database', () => ({ forgetCachedConnection: mocks.forget }))
vi.mock('@/components/ui/sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

const goodEntry = {
  manifestPath: '/data/backups/manual-2.manifest.json',
  databasePath: '/data/backups/manual-2.db',
  createdAt: 1_700_000_000_000,
  appVersion: '0.0.1-dev.2',
  tables: 12,
  rows: 340,
  hasVault: true,
  problem: '',
}

const preview = {
  manifestPath: goodEntry.manifestPath,
  databasePath: goodEntry.databasePath,
  databaseSha256: 'abc',
  vaultPath: '/data/backups/manual-2.vault.json',
  backupAppVersion: '0.0.1-dev.2',
  backupCreatedAt: goodEntry.createdAt,
  tables: 12,
  rows: 340,
  preRestoreSnapshot: '/data/pre-restore-1.db',
  externalCredentialRefs: 0,
  missingExternalCredentialRefs: 0,
  sourceLocalProfileId: null,
  currentLocalProfileId: 'local-profile',
  credentialsNeedRebind: false,
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('RC TASK 04 — a backup can be restored from the GUI', () => {
  it('lists the backups the backend reports', async () => {
    mocks.invoke.mockResolvedValue([goodEntry])
    render(<RestoreBackupPanel />)

    expect(await screen.findByTestId('restore-entry')).toBeTruthy()
    expect(mocks.invoke).toHaveBeenCalledWith('user_backup_list')
  })

  it('walks list → preview → confirm → restore, naming the file at each step', async () => {
    mocks.invoke.mockImplementation(async command => {
      if (command === 'user_backup_list') return [goodEntry]
      if (command === 'user_backup_inspect') return preview
      return {
        databasePath: goodEntry.databasePath,
        vaultPath: preview.vaultPath,
        preRestoreSnapshot: preview.preRestoreSnapshot,
        preRestoreVault: null,
        stages: ['VERIFY', 'COMMIT'],
      }
    })
    render(<RestoreBackupPanel />)

    fireEvent.click(await screen.findByTestId('restore-entry-action'))

    /*
     * The confirmation names the file and the counts. A dialog that only asks "are you
     * sure?" teaches people to click it; one they have to read does not.
     */
    const confirm = await screen.findByTestId('restore-confirm')
    expect(confirm.textContent).toContain('manual-2.db')
    expect(confirm.textContent).toContain('12 table(s), 340 row(s)')

    // Nothing has been applied yet: selecting a backup must not touch the data.
    expect(mocks.invoke).not.toHaveBeenCalledWith(
      'user_backup_restore',
      expect.anything(),
    )

    fireEvent.click(screen.getByTestId('restore-confirm-apply'))

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith('user_backup_restore', {
        manifestPath: goodEntry.manifestPath,
      }),
    )
    const done = await screen.findByTestId('restore-done')
    expect(done.textContent).toContain(preview.preRestoreSnapshot)
  })

  it('lists an unusable backup with its reason instead of hiding it', async () => {
    /*
     * The entry a user most needs to see is the one that no longer works — it is the copy
     * they are counting on. Hiding it would read as "you have no backups" when the truth
     * is worse. The action is disabled and the reason is rendered.
     */
    mocks.invoke.mockResolvedValue([
      {
        ...goodEntry,
        problem:
          'the backup’s database does not match its manifest: recorded aa, on disk bb',
      },
    ])
    render(<RestoreBackupPanel />)

    const entry = await screen.findByTestId('restore-entry')
    expect(entry.textContent).toContain('does not match its manifest')
    const action = screen.getByTestId(
      'restore-entry-action',
    ) as HTMLButtonElement
    expect(action.disabled).toBe(true)
  })

  it('warns before restoring system credentials that are no longer reachable', async () => {
    const needsRebind = {
      ...preview,
      externalCredentialRefs: 2,
      missingExternalCredentialRefs: 2,
      sourceLocalProfileId: 'other-device-profile',
      credentialsNeedRebind: true,
    }
    mocks.invoke.mockImplementation(async command => {
      if (command === 'user_backup_list') return [goodEntry]
      if (command === 'user_backup_inspect') return needsRebind
      return {
        databasePath: goodEntry.databasePath,
        vaultPath: preview.vaultPath,
        preRestoreSnapshot: preview.preRestoreSnapshot,
        preRestoreVault: null,
        stages: ['VERIFY', 'COMMIT'],
        externalCredentialRefs: 2,
        missingExternalCredentialRefs: 2,
        credentialsNeedRebind: true,
      }
    })
    render(<RestoreBackupPanel />)

    fireEvent.click(await screen.findByTestId('restore-entry-action'))
    const warning = await screen.findByTestId('restore-external-credentials')
    expect(warning.textContent).toContain('system credential')
    expect(warning.textContent).toContain('rebind')

    fireEvent.click(screen.getByTestId('restore-confirm-apply'))
    const after = await screen.findByTestId('restore-credential-scope')
    expect(after.textContent).toContain('rebind')
  })

  it('says there are no backups rather than rendering an empty list', async () => {
    mocks.invoke.mockResolvedValue([])
    render(<RestoreBackupPanel />)
    expect(await screen.findByTestId('restore-list-empty')).toBeTruthy()
    expect(en['settings.restoreListEmpty']).toBeTruthy()
  })

  it('shows the verification refusal instead of a confirmation', async () => {
    /*
     * A backup can pass the list (its manifest exists) and fail the re-verification the
     * preview performs — the file changed between the two reads. The user must land back on
     * the list with the reason, not on a confirmation for something that will not apply.
     */
    mocks.invoke.mockImplementation(async command => {
      if (command === 'user_backup_list') return [goodEntry]
      throw 'the backup’s vault does not match its manifest'
    })
    render(<RestoreBackupPanel />)

    fireEvent.click(await screen.findByTestId('restore-entry-action'))
    const error = await screen.findByTestId('restore-error')
    expect(error.textContent).toContain('vault does not match')
    expect(screen.queryByTestId('restore-confirm')).toBeNull()
  })

  it('reports a failed restore and does not claim success', async () => {
    mocks.invoke.mockImplementation(async command => {
      if (command === 'user_backup_list') return [goodEntry]
      if (command === 'user_backup_inspect') return preview
      throw 'a migration is in progress; restoring now would replace a database that is being altered'
    })
    render(<RestoreBackupPanel />)

    fireEvent.click(await screen.findByTestId('restore-entry-action'))
    fireEvent.click(await screen.findByTestId('restore-confirm-apply'))

    const error = await screen.findByTestId('restore-error')
    expect(error.textContent).toContain('migration is in progress')
    expect(screen.queryByTestId('restore-done')).toBeNull()
  })

  it('drops the cached database handle once a restore has replaced the file', async () => {
    /*
     * ## Why the panel has to touch the connection cache
     *
     * The backend closes the plugin's pool before it swaps the file — that is what lets the
     * swap happen on Windows at all. The `Database` this frontend cached belonged to that
     * pool, so after a successful restore every query through it fails; the handle has to
     * be dropped so the next `getDb()` opens the file that is now live.
     *
     * Asserted by call order, not by "was called": dropping the handle *before* the command
     * would break the app for a restore that gets refused, which is the mistake this pins.
     */
    const order: string[] = []
    mocks.forget.mockImplementation(() => {
      order.push('forget')
    })
    mocks.invoke.mockImplementation(async command => {
      if (command === 'user_backup_list') return [goodEntry]
      if (command === 'user_backup_inspect') return preview
      order.push('restore')
      return {
        databasePath: goodEntry.databasePath,
        vaultPath: preview.vaultPath,
        preRestoreSnapshot: preview.preRestoreSnapshot,
        preRestoreVault: null,
        stages: ['VERIFY', 'COMMIT'],
      }
    })
    render(<RestoreBackupPanel />)

    fireEvent.click(await screen.findByTestId('restore-entry-action'))
    fireEvent.click(await screen.findByTestId('restore-confirm-apply'))

    await screen.findByTestId('restore-done')
    expect(order).toEqual(['restore', 'forget'])
  })

  it('keeps the cached handle when the restore is refused', async () => {
    /*
     * A refused restore leaves the live database exactly as it was, so the running app must
     * keep working. Only a command that succeeded justifies throwing the connection away.
     */
    mocks.forget.mockClear()
    mocks.invoke.mockImplementation(async command => {
      if (command === 'user_backup_list') return [goodEntry]
      if (command === 'user_backup_inspect') return preview
      throw 'the manifest no longer matches the snapshot on disk'
    })
    render(<RestoreBackupPanel />)

    fireEvent.click(await screen.findByTestId('restore-entry-action'))
    fireEvent.click(await screen.findByTestId('restore-confirm-apply'))

    expect(await screen.findByTestId('restore-error')).toBeTruthy()
    expect(mocks.forget).not.toHaveBeenCalled()
  })

  it('drops a closed-pool handle when a restore fails after quiesce', async () => {
    /*
     * Closing the pool is irreversible for this process. A failure after that point did
     * not swap the file, but it did leave every cached handle pointing at a closed pool;
     * keeping it would turn the original restore error into a broken app.
     */
    mocks.invoke.mockImplementation(async command => {
      if (command === 'user_backup_list') return [goodEntry]
      if (command === 'user_backup_inspect') return preview
      if (command === 'database_pool_is_closed') return true
      throw 'the staged database failed its integrity check'
    })
    render(<RestoreBackupPanel />)

    fireEvent.click(await screen.findByTestId('restore-entry-action'))
    fireEvent.click(await screen.findByTestId('restore-confirm-apply'))

    expect(await screen.findByTestId('restore-error')).toBeTruthy()
    expect(mocks.invoke).toHaveBeenCalledWith('database_pool_is_closed')
    expect(mocks.forget).toHaveBeenCalledTimes(1)
  })
})
