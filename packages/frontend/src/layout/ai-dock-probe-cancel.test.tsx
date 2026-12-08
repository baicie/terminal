import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/locales'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))

import { AiDock } from './ai-dock-view'
import { AiRunner } from '@/features/ai/ai-runner'
import type { ModelProfilePublic } from '@/features/ai/model-profile'

function profile(): ModelProfilePublic {
  return {
    id: 'p-1',
    name: 'Local',
    provider: 'local',
    endpoint: 'http://127.0.0.1:11434/v1',
    modelId: 'llama3',
    temperature: null,
    maxOutputTokens: 64,
    timeoutMs: 5_000,
    streaming: true,
    secretRef: null,
    enabled: true,
    createdAt: 0,
    updatedAt: 0,
  }
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
})

describe('the AI dock cancellation boundary', () => {
  it('aborts the host Probe when the dock closes mid-tool turn', async () => {
    const cancelProbe = vi.fn()
    const aiCancels: string[] = []
    let requestId = ''
    let resolveTool: ((value: { ok: true; text: string }) => void) | undefined
    const runner = new AiRunner({
      generate: async (input, onEvent) => {
        requestId = (input as { requestId: string }).requestId
        onEvent({
          type: 'toolCall',
          id: 'call-dock-close',
          name: 'inspect_server_resource',
        })
        return { sent: true }
      },
      runResourceTool: input => {
        input.signal?.addEventListener('abort', () => {
          cancelProbe('tool:' + input.requestId)
        })
        return new Promise(resolve => {
          resolveTool = resolve
        })
      },
      cancel: async id => {
        aiCancels.push(id)
        return true
      },
      visibleSessionId: () => 'tab-1',
      onState: () => undefined,
      nextRunId: () => 'run-probe-close',
    })
    const view = render(
      <AiDock
        runner={runner}
        profiles={[profile()]}
        selectedText={null}
        sessionId="tab-1"
        hostId="h-1"
        onClose={() => undefined}
      />,
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Inspect server resources' }),
    )
    const send = await screen.findByRole('button', { name: 'Send this text' })
    await waitFor(() =>
      expect((send as HTMLButtonElement).disabled).toBe(false),
    )
    fireEvent.click(send)
    await waitFor(() => expect(requestId).not.toBe(''))

    view.unmount()

    await waitFor(() => expect(aiCancels).toContain(requestId))
    expect(cancelProbe).toHaveBeenCalledWith('tool:' + requestId)
    resolveTool?.({ ok: true, text: 'host: Host A' })
    await waitFor(() => expect(runner.current().status).toBe('cancelled'))
  })
})
