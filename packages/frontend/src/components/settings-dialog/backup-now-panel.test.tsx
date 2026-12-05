// DDQ15 — the backup button must call the command, and report what it got.
//
// ## What the audit found
//
// The snapshot machinery existed and no user could reach it. A panel that renders but
// invokes nothing would look like the fix while being the same defect one layer up, so
// the assertions here are on the **invoke** and on the **report**, not on the button's
// existence.
//
// ## Why the failure case asserts the reason is shown inline
//
// `backup_database_now` refuses for real reasons — a migration in progress, an unwritable
// backups directory. A toast that fades is the wrong surface for a sentence the user has
// to act on, so the message is also rendered in the panel.

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/locales/en'
import { BackupNowPanel } from './backup-now-panel'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn<(command: string) => Promise<unknown>>(),
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))
vi.mock('@/components/ui/sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

beforeEach(() => {
  vi.clearAllMocks()
})

describe('DDQ15 — a user can take a full backup from the app', () => {
  it('invokes the backup command and reports the path and row count', async () => {
    mocks.invoke.mockResolvedValue({
      databasePath: '/tmp/backups/manual-1.db',
      vaultPath: '/tmp/backups/manual-1.vault.json',
      tables: 12,
      rows: 340,
      vaultCopied: true,
      externalCredentialRefs: 1,
    })
    render(<BackupNowPanel />)

    fireEvent.click(screen.getByTestId('backup-now'))

    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('backup_database_now'))
    const result = await screen.findByTestId('backup-now-result')
    expect(result.textContent).toContain('/tmp/backups/manual-1.db')
    expect(result.textContent).toContain('12 table(s), 340 row(s)')
    expect(result.textContent).toContain('+ vault')
    expect(result.textContent).toContain('1 system credential reference(s) not included')
  })

  it('says so when the profile has no vault, instead of implying a complete backup', async () => {
    /*
     * A database snapshot without a vault restores hosts that point at ciphertext nobody
     * has. The report has to distinguish "no vault yet" from "vault copied", because the
     * user's next step differs: nothing to do versus restore the other file too.
     */
    mocks.invoke.mockResolvedValue({
      databasePath: '/tmp/backups/manual-2.db',
      vaultPath: null,
      tables: 3,
      rows: 1,
      vaultCopied: false,
    })
    render(<BackupNowPanel />)

    fireEvent.click(screen.getByTestId('backup-now'))
    const result = await screen.findByTestId('backup-now-result')
    expect(result.textContent).toContain('no vault on this profile')
    expect(result.textContent).not.toContain('+ vault')
  })

  it('shows the refusal reason inline when the command fails', async () => {
    mocks.invoke.mockRejectedValue(
      'a migration is in progress; the backup would capture a half-migrated schema',
    )
    render(<BackupNowPanel />)

    fireEvent.click(screen.getByTestId('backup-now'))
    const error = await screen.findByTestId('backup-now-error')
    expect(error.textContent).toContain('half-migrated schema')
    expect(screen.queryByTestId('backup-now-result')).toBeNull()
  })

  it('disables the button while the backup is running', async () => {
    // Two clicks would mean two snapshots seconds apart; the second one is never what
    // the user wanted and costs a full VACUUM.
    let resolve: (value: unknown) => void = () => {}
    mocks.invoke.mockReturnValue(
      new Promise(done => {
        resolve = done
      }),
    )
    render(<BackupNowPanel />)

    const button = screen.getByTestId('backup-now') as HTMLButtonElement
    fireEvent.click(button)
    await waitFor(() => expect(button.disabled).toBe(true))
    resolve({ databasePath: '/x', vaultPath: null, tables: 1, rows: 0, vaultCopied: false })
    await waitFor(() => expect(button.disabled).toBe(false))
  })

  it('names the panel in the user-facing vocabulary of the export it sits above', async () => {
    // The export panel's own heading is looked up from the same locale file; if the key
    // were missing this renders the raw key, which is what `looksUntranslated` catches
    // in the GUI specs.
    render(<BackupNowPanel />)
    expect(screen.getByText(en['settings.backupNow'])).toBeTruthy()
    expect(screen.getByText(en['settings.backupNowDesc'])).toBeTruthy()
  })
})
