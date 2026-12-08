import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/locales'

const { mountDiagnosticCard } = vi.hoisted(() => ({
  mountDiagnosticCard: vi.fn(),
}))
vi.mock('./diagnostic-card-controller', () => ({ mountDiagnosticCard }))

import { ServerDiagnosticsPanel } from './ServerDiagnosticsPanel'

function mountResult() {
  return {
    surfaceId: 'surface-1',
    commit: vi.fn(() => true),
    refresh: vi.fn(async () => undefined),
    onAction: vi.fn(),
    close: vi.fn(),
  }
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  mountDiagnosticCard.mockReset()
  mountDiagnosticCard.mockReturnValue(mountResult())
})

describe('ServerDiagnosticsPanel', () => {
  it('opens one fixed local view and closes it when switching', async () => {
    const { unmount } = render(
      <ServerDiagnosticsPanel
        hostId="host-a"
        sessionId="session-a"
        hostLabel="Host A"
      />,
    )
    fireEvent.click(screen.getByTestId('genui-diagnostics-processes'))
    await waitFor(() => expect(mountDiagnosticCard).toHaveBeenCalledTimes(1))
    expect(mountDiagnosticCard.mock.calls[0][0]).toMatchObject({
      view: 'processes',
      target: { hostId: 'host-a', sessionId: 'session-a' },
    })
    const firstClose = mountDiagnosticCard.mock.results[0].value.close

    fireEvent.click(screen.getByTestId('genui-diagnostics-logs'))
    await waitFor(() => expect(mountDiagnosticCard).toHaveBeenCalledTimes(2))
    expect(mountDiagnosticCard.mock.calls[1][0]).toMatchObject({ view: 'logs' })
    expect(
      screen.getByTestId('genui-diagnostics-log-hint').textContent,
    ).toMatch(/remote host log/i)
    expect(firstClose).toHaveBeenCalled()

    unmount()
    expect(mountDiagnosticCard.mock.results[1].value.close).toHaveBeenCalled()
  })

  it('keeps the entry disabled without an active SSH session', () => {
    render(
      <ServerDiagnosticsPanel
        hostId={null}
        sessionId={null}
        hostLabel={null}
      />,
    )
    expect(
      (screen.getByTestId('genui-diagnostics-processes') as HTMLButtonElement)
        .disabled,
    ).toBe(true)
    expect(
      (screen.getByTestId('genui-diagnostics-logs') as HTMLButtonElement)
        .disabled,
    ).toBe(true)
  })

  it('shows a create failure and allows retry', async () => {
    mountDiagnosticCard.mockImplementationOnce(options => {
      options.createError('create')
      return null
    })
    render(
      <ServerDiagnosticsPanel
        hostId="host-a"
        sessionId="session-a"
        hostLabel="Host A"
      />,
    )
    fireEvent.click(screen.getByTestId('genui-diagnostics-processes'))
    expect(await screen.findByTestId('genui-diagnostics-error')).toBeTruthy()
    mountDiagnosticCard.mockReturnValue(mountResult())
    fireEvent.click(screen.getByRole('button', { name: /retry/i }))
    await waitFor(() => expect(mountDiagnosticCard).toHaveBeenCalledTimes(2))
  })
})
