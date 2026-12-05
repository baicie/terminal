import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type * as GenUi from '@zeus-web/genui'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/locales'

const createSurfaceMock = vi.fn()
const disposeMock = vi.fn()

vi.mock('@zeus-web/genui', async importOriginal => {
  const actual = await importOriginal<typeof GenUi>()
  return {
    ...actual,
    createGenUiController: () => ({
      createSurface: (...args: unknown[]) => createSurfaceMock(...args),
      dispose: disposeMock,
    }),
  }
})

vi.mock('@/features/inspector/inspector-probe', () => ({
  runInspectorProbe: vi.fn(),
}))

vi.mock('@/features/inspector/tauri-inspector-exec', () => ({
  tauriInspectorExec: { exec: vi.fn(), cancelLast: vi.fn() },
}))

import { ServerResourcePanel } from './ServerResourcePanel'

beforeEach(async () => {
  createSurfaceMock.mockReset()
  disposeMock.mockReset()
  createSurfaceMock.mockResolvedValue({
    ok: false,
    error: { code: 'GENUI_INTEGRITY', message: 'duplicate surface' },
  })
  await i18n.changeLanguage('en')
})

describe('server resource surface creation failure', () => {
  it('shows a localized error and a working retry instead of an empty card', async () => {
    render(
      <ServerResourcePanel
        hostId="host-a"
        sessionId="session-a"
        hostLabel="prod-a"
      />,
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'View server resources' }),
    )

    await waitFor(() =>
      expect(
        screen.getByTestId('genui-resource-create-error').textContent,
      ).toContain('Could not create the resource surface.'),
    )
    expect(disposeMock).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(createSurfaceMock).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(screen.getByTestId('genui-resource-create-error')).toBeTruthy(),
    )
  })
})
