import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import en from '@/locales/en'
import type { ImportSecretsDiagnosis } from '@/service/sync'
import { ImportPreviewCard } from './import-preview-card'
import type { ImportPreview } from './export-import-operations'

function diagnosis(
  overrides: Partial<ImportSecretsDiagnosis> = {},
): ImportSecretsDiagnosis {
  return {
    hosts: 0,
    sshKeys: 0,
    counts: {
      hostPasswords: 0,
      hostPrivateKeys: 0,
      sshKeyPrivateKeys: 0,
      sshKeyPassphrases: 0,
    },
    rows: [],
    sourceCredentialRefs: [],
    needsDecision: false,
    ...overrides,
  }
}

function preview(overrides: Partial<ImportPreview> = {}): ImportPreview {
  return {
    hosts: 1,
    groups: 0,
    snippets: 0,
    snippetPackages: 0,
    workspaces: 0,
    sshKeys: 0,
    knownHosts: 0,
    conflicts: [],
    ...overrides,
  }
}

function renderCard(
  options: {
    importPreview?: ImportPreview
    secrets?: ImportSecretsDiagnosis
    importMode?: 'merge' | 'replace'
  } = {},
) {
  const onImport = vi.fn()
  render(
    <ImportPreviewCard
      importMode={options.importMode ?? 'replace'}
      preview={options.importPreview ?? preview()}
      content="{}"
      secrets={options.secrets ?? diagnosis()}
      onModeChange={vi.fn()}
      onReset={vi.fn()}
      onImport={onImport}
      onMigrateSecrets={vi.fn()}
      onDiscardSecrets={vi.fn()}
      onCancelSecrets={vi.fn()}
    />,
  )
  return onImport
}

describe('C8 import preview', () => {
  it('shows source-device credentials that will need rebinding', () => {
    renderCard({
      secrets: diagnosis({
        sourceCredentialRefs: [
          {
            resource: 'host',
            id: 'h1',
            name: 'System host',
            kinds: [],
          },
        ],
      }),
    })
    const notice = screen.getByTestId('import-source-credentials')
    expect(notice.textContent).toContain('1 item(s) imported without credentials')
  })

  it('requires acknowledgement before a replace that changes identities', () => {
    const onImport = renderCard({
      importPreview: preview({
        conflicts: [
          {
            resource: 'host',
            id: 'h1',
            name: 'Renamed',
            localTarget: 'root@old.example:22',
            importedTarget: 'root@new.example:22',
          },
        ],
      }),
    })
    const button = screen.getByTestId('import-confirm') as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox'))
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    expect(onImport).toHaveBeenCalledTimes(1)
    expect(en['settings.importConflictAcknowledge']).toBeTruthy()
  })
})
