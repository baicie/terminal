// The AI dock: what the user must see before and after sending.
//
// The design's rules that are UI-visible: the destination is printed, the context is
// previewed and approved (not implied by selecting text), an empty answer is shown as
// empty, and a generated command carries its risk flags.

import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/locales'

const navigateMock = vi.fn()
vi.mock('react-router-dom', () => ({ useNavigate: () => navigateMock }))
const draftSaveMock = vi.hoisted(() =>
  vi.fn(async () => ({
    ok: true,
    snippet: { id: 'snippet-1', name: 'saved', script: 'ls' },
  })),
)
vi.mock('@/features/extensions/snippet-draft-save', () => ({
  saveDraftAsSnippet: draftSaveMock,
}))
import { AiDock } from './ai-dock-view'
import { AiRunner, type AiRuntimeDeps } from '@/features/ai/ai-runner'
import type { ModelProfilePublic } from '@/features/ai/model-profile'
import type { AiBackendEvent } from '@/features/ai/ai-ipc'
import { MAX_CONTEXT_BYTES } from '@/features/ai/context-review'

function profile(
  overrides: Partial<ModelProfilePublic> = {},
): ModelProfilePublic {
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
    ...overrides,
  }
}

function backend(events: AiBackendEvent[], options: { hang?: boolean } = {}) {
  const calls: unknown[] = []
  const cancels: string[] = []
  return {
    calls,
    cancels,
    generate: async (
      input: unknown,
      onEvent: (event: AiBackendEvent) => void,
    ) => {
      calls.push(input)
      if (options.hang) {
        await new Promise<void>(() => undefined)
      }
      for (const event of events) onEvent(event)
      return { sent: true }
    },
    cancel: async (requestId: string) => {
      cancels.push(requestId)
      return true
    },
  }
}

function setup(
  options: {
    events?: AiBackendEvent[]
    profiles?: ModelProfilePublic[]
    selectedText?: string | null
    sessionId?: string | null
    hang?: boolean
    available?: boolean | null
  } = {},
) {
  let counter = 0
  const ipc = backend(
    options.events ?? [
      { type: 'chunk', text: 'It lists pods.' },
      { type: 'done' },
    ],
    { hang: options.hang },
  )
  const deps: AiRuntimeDeps = {
    generate: ipc.generate,
    cancel: ipc.cancel,
    visibleSessionId: () =>
      options.sessionId === undefined ? 'tab-1' : options.sessionId,
    onState: () => undefined,
    nextRunId: () => `run-${++counter}`,
  }
  const runner = new AiRunner(deps)
  const onClose = vi.fn()
  const view = render(
    <AiDock
      runner={runner}
      profiles={options.profiles ?? [profile()]}
      available={options.available}
      selectedText={
        options.selectedText === undefined
          ? 'kubectl get pods'
          : options.selectedText
      }
      sessionId="tab-1"
      hostId="h-1"
      onClose={onClose}
    />,
  )
  return { runner, onClose, ipc, unmount: view.unmount }
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  draftSaveMock.mockClear()
})

async function clickSend() {
  // The approval digest is computed with Web Crypto after each edit. The button
  // starts as "Preparing..." and only becomes the send action once the current
  // draft has a digest.
  const button = await screen.findByRole(
    'button',
    { name: 'Send this text' },
    { timeout: 5_000 },
  )
  await waitFor(() => {
    expect((button as HTMLButtonElement).disabled).toBe(false)
  })
  fireEvent.click(button)
}

describe('the destination is visible', () => {
  it('prints the provider, model and endpoint', () => {
    // A dock that says "AI" and sends to whatever is selected is the failure the
    // endpoint rules exist to prevent.
    setup()
    const endpoint = screen.getByTestId('ai-endpoint')
    expect(endpoint.textContent).toContain('local')
    expect(endpoint.textContent).toContain('llama3')
    expect(endpoint.textContent).toContain('http://127.0.0.1:11434/v1')
  })

  it('says what to do when no profile exists', () => {
    setup({ profiles: [] })
    expect(screen.getByText(/Add a model profile in Settings/i)).toBeTruthy()
  })

  it('reports an unusable profile rather than greying the button silently', () => {
    setup({ profiles: [profile({ enabled: false })] })
    expect(screen.getByTestId('ai-profile-issue')).toBeTruthy()
  })

  it('separates a build without AI from a build with no profile', () => {
    setup({ profiles: [], available: false })
    expect(screen.getByTestId('ai-feature-disabled').textContent).toMatch(
      /without the AI transport/i,
    )
    expect(screen.queryByRole('button', { name: 'Send this text' })).toBeNull()
  })
})

describe('selecting text is not consent', () => {
  it('asks for approval with a preview before sending', () => {
    setup()
    expect(screen.getByTestId('ai-context-preview')).toBeTruthy()
    expect(screen.getByTestId('ai-original-context').textContent).toBe(
      'kubectl get pods',
    )
    // Nothing has been sent: the answer area does not exist yet.
    expect(screen.queryByTestId('ai-answer')).toBeNull()
  })

  it('says so when nothing is selected', () => {
    setup({ selectedText: null })
    expect(screen.getByTestId('ai-no-selection')).toBeTruthy()
    expect(screen.queryByTestId('ai-context-preview')).toBeNull()
  })

  it('sends only after the button is pressed, and then shows the answer', async () => {
    const { runner } = setup()
    await clickSend()
    await waitFor(() => expect(screen.getByTestId('ai-answer')).toBeTruthy())
    expect(screen.getByTestId('ai-answer').textContent).toBe('It lists pods.')
    expect(runner.current().status).toBe('completed')
  })

  it('shows the byte count of what will be sent', () => {
    setup()
    // 16 bytes for "kubectl get pods".
    expect(screen.getByText(/16 bytes/)).toBeTruthy()
  })
})

describe('the user edits the exact text that is sent', () => {
  it('shows the original and the final draft with explicit labels', () => {
    setup()
    expect(screen.getByText('Original selection')).toBeTruthy()
    expect(screen.getByText('Final text')).toBeTruthy()
    expect(screen.getByTestId('ai-original-context').textContent).toBe(
      'kubectl get pods',
    )
    expect(
      (screen.getByLabelText('Final text') as HTMLTextAreaElement).value,
    ).toBe('kubectl get pods')
  })

  it('does not call the backend while the draft is being edited', () => {
    const { ipc } = setup()
    fireEvent.change(screen.getByLabelText('Final text'), {
      target: { value: 'kubectl get deployments' },
    })
    expect(ipc.calls).toHaveLength(0)
  })

  it('sends only the final text, never the removed sentinel or the edit trail', async () => {
    const { ipc } = setup({
      selectedText: 'keep SECRET_SENTINEL_123 drop',
    })
    fireEvent.change(screen.getByLabelText('Final text'), {
      target: { value: 'keep' },
    })
    await clickSend()

    await waitFor(() => expect(ipc.calls).toHaveLength(1))
    const request = ipc.calls[0] as {
      context: Record<string, unknown>
    }
    expect(request.context.text).toBe('keep')
    expect(Object.keys(request.context).sort()).toEqual([
      'action',
      'approvalVersion',
      'approved',
      'contentSha256',
      'destination',
      'question',
      'text',
    ])
    expect(request.context.question).toBe('keep')
    expect(JSON.stringify(request)).not.toContain('SECRET_SENTINEL_123')
    expect(JSON.stringify(request)).not.toContain('redactionEdits')
  })

  it('restores the frozen original selection', () => {
    setup()
    const textarea = screen.getByLabelText('Final text') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: 'something else' } })
    fireEvent.click(screen.getByRole('button', { name: 'Restore original' }))
    expect(textarea.value).toBe('kubectl get pods')
  })

  it('counts the final UTF-8 bytes, not UTF-16 code units', () => {
    setup()
    fireEvent.change(screen.getByLabelText('Final text'), {
      target: { value: '你好🙂' },
    })
    // Six bytes for the two CJK characters and four for the emoji.
    expect(screen.getByTestId('ai-context-bytes').textContent).toContain(
      '10 bytes / 65536 bytes',
    )
  })

  it('refuses an empty draft but keeps it editable', async () => {
    setup()
    const textarea = screen.getByLabelText('Final text') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '' } })
    expect(screen.getByTestId('ai-context-problem').textContent).toMatch(
      /empty/i,
    )
    expect(
      (
        screen.getByRole('button', {
          name: 'Send this text',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true)

    fireEvent.change(textarea, { target: { value: 'ls' } })
    expect(screen.queryByTestId('ai-context-problem')).toBeNull()
    await waitFor(() => {
      expect(
        (
          screen.getByRole('button', {
            name: 'Send this text',
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false)
    })
  })

  it('refuses an over-limit draft but keeps it editable', async () => {
    setup()
    const textarea = screen.getByLabelText('Final text') as HTMLTextAreaElement
    fireEvent.change(textarea, {
      target: { value: 'x'.repeat(MAX_CONTEXT_BYTES + 1) },
    })
    expect(screen.getByTestId('ai-context-problem').textContent).toMatch(
      /limit/i,
    )
    expect(
      (
        screen.getByRole('button', {
          name: 'Send this text',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true)

    fireEvent.change(textarea, { target: { value: 'ls' } })
    expect(screen.queryByTestId('ai-context-problem')).toBeNull()
    await waitFor(() => {
      expect(
        (
          screen.getByRole('button', {
            name: 'Send this text',
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false)
    })
  })

  it('lets the IME keep Enter during composition', () => {
    const { ipc } = setup()
    const textarea = screen.getByLabelText('Final text')
    fireEvent.compositionStart(textarea)
    fireEvent.keyDown(textarea, {
      key: 'Enter',
      code: 'Enter',
      keyCode: 229,
      isComposing: true,
    })
    fireEvent.compositionEnd(textarea)
    expect(ipc.calls).toHaveLength(0)
    expect(screen.queryByTestId('ai-answer')).toBeNull()
  })

  it('sends once even when the confirmation is double-clicked', async () => {
    const { ipc } = setup()
    const send = await screen.findByRole('button', { name: 'Send this text' })
    await waitFor(() =>
      expect((send as HTMLButtonElement).disabled).toBe(false),
    )
    fireEvent.click(send)
    fireEvent.click(send)
    await waitFor(() => expect(screen.getByTestId('ai-answer')).toBeTruthy())
    expect(ipc.calls).toHaveLength(1)
  })

  it('passes each of the four actions to the request without auto-running anything', async () => {
    const cases = [
      ['Explain selection', 'explain-selection'],
      ['Explain error', 'explain-error'],
      ['Summarize output', 'summarize-output'],
      ['Draft command', 'draft-command'],
    ] as const
    for (const [label, action] of cases) {
      const { ipc, unmount } = setup()
      fireEvent.click(screen.getByRole('button', { name: label }))
      await clickSend()
      await waitFor(() => expect(ipc.calls).toHaveLength(1))
      expect((ipc.calls[0] as { action: string }).action).toBe(action)
      unmount()
    }
  })

  it('saves a generated command only through the explicit name-and-save dialog', async () => {
    setup({
      events: [
        { type: 'chunk', text: 'sudo rm -rf /var/log' },
        { type: 'done' },
      ],
    })
    fireEvent.click(screen.getByRole('button', { name: 'Draft command' }))
    await clickSend()
    await waitFor(() => expect(screen.getByTestId('ai-answer')).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: 'Save as snippet' }))
    const dialog = screen.getByRole('dialog')
    expect(
      within(dialog).getByRole('heading', { name: 'Save as snippet' }),
    ).toBeTruthy()
    const nameInput = within(dialog).getByLabelText('Snippet name')
    fireEvent.keyDown(nameInput, {
      key: 'Enter',
      keyCode: 229,
      isComposing: true,
    })
    expect(draftSaveMock).not.toHaveBeenCalled()
    fireEvent.change(nameInput, {
      target: { value: 'Log cleanup' },
    })
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Save as snippet' }),
    )

    await waitFor(() => {
      expect(draftSaveMock).toHaveBeenCalledWith({
        text: 'sudo rm -rf /var/log',
        name: 'Log cleanup',
      })
    })
  })
})

describe('results are framed honestly', () => {
  it('shows an empty answer as empty, not as a spinner', async () => {
    setup({ events: [{ type: 'done' }] })
    await clickSend()
    await waitFor(() =>
      expect(screen.getByText(/returned an empty answer/i)).toBeTruthy(),
    )
  })

  it('marks a result from another session as stale', async () => {
    const { runner } = setup()
    await clickSend()
    await waitFor(() => expect(screen.getByTestId('ai-answer')).toBeTruthy())
    runner.sessionChanged('tab-2')
    await waitFor(() => expect(screen.getByTestId('ai-stale')).toBeTruthy())
  })

  it('shows a failure message rather than a bare status', async () => {
    setup({
      events: [
        {
          type: 'failed',
          failure: {
            kind: 'unauthorized',
            message: 'The API key was rejected.',
          },
        },
      ],
    })
    await clickSend()
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toMatch(/rejected/i),
    )
  })

  it('returns to review on Retry and mints a new request on the next Send', async () => {
    const { ipc } = setup({
      events: [
        {
          type: 'failed',
          failure: { kind: 'offline', message: 'The provider is offline.' },
        },
      ],
    })
    await clickSend()
    await waitFor(() => expect(screen.getByTestId('ai-retry')).toBeTruthy())
    fireEvent.click(screen.getByTestId('ai-retry'))

    expect(screen.getByTestId('ai-context-preview')).toBeTruthy()
    expect(ipc.calls).toHaveLength(1)

    await clickSend()
    await waitFor(() => expect(ipc.calls).toHaveLength(2))
    const ids = ipc.calls.map(call => (call as { requestId: string }).requestId)
    expect(new Set(ids).size).toBe(2)
  })

  it('cancels the in-flight request when the dock closes', async () => {
    const { ipc, unmount } = setup({ hang: true })
    await clickSend()
    await waitFor(() => expect(ipc.calls).toHaveLength(1))

    unmount()

    await waitFor(() => expect(ipc.cancels).toHaveLength(1))
    expect(ipc.cancels[0]).toBe(
      (ipc.calls[0] as { requestId: string }).requestId,
    )
  })

  it('always says nothing is run automatically', () => {
    setup()
    expect(screen.getByText(/Nothing is run automatically/i)).toBeTruthy()
  })
})

describe('draft commands carry their risk', () => {
  it('flags a destructive draft', async () => {
    setup({
      events: [
        { type: 'chunk', text: 'sudo rm -rf /var/log' },
        { type: 'done' },
      ],
    })
    fireEvent.click(screen.getByRole('button', { name: 'Draft command' }))
    await clickSend()
    await waitFor(() => expect(screen.getByTestId('ai-risk')).toBeTruthy())
    expect(screen.getByTestId('ai-risk').textContent).toMatch(
      /recursively|elevated/,
    )
  })

  it('offers save-as-snippet only for a draft', async () => {
    setup({ events: [{ type: 'chunk', text: 'ls -la' }, { type: 'done' }] })
    // Explain selection: no save control.
    await clickSend()
    await waitFor(() => expect(screen.getByTestId('ai-answer')).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'Save as snippet' })).toBeNull()
  })
})

describe('closing', () => {
  it('calls the close handler', () => {
    const { onClose } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalled()
  })
})

describe('the first-run path has an entry point', () => {
  it('offers a way into Settings instead of only describing it', () => {
    // Telling the user "add a profile in Settings" without a control leaves them to
    // find the exact tab. The dock's first-run state is the only thing they see.
    setup({ profiles: [] })
    const button = screen.getByRole('button', { name: 'Open Settings' })
    fireEvent.click(button)
    expect(navigateMock).toHaveBeenCalledWith('/settings')
  })
})
