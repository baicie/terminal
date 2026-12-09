import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import i18n from '@/locales'
import { AiRunner, type AiRuntimeDeps } from '../ai-runner'
import type { ModelProfilePublic } from '../model-profile'
import { __resetConversationThreadsForTests, threadForTab } from './store'
import { ConversationPanel } from './ConversationPanel'
import { useAppStore } from '@/store/app'

const profile: ModelProfilePublic = {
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

function runner(): AiRunner {
  const deps: AiRuntimeDeps = {
    generate: async (_input, onEvent) => {
      onEvent({ type: 'chunk', text: 'hello from the model' })
      onEvent({ type: 'done' })
      return { sent: true }
    },
    cancel: async () => true,
    visibleSessionId: () => 'tab-1',
    visibleBackendSessionId: () => 'ssh-1',
    onState: () => undefined,
    nextRunId: () => 'run-1',
  }
  return new AiRunner(deps)
}

describe('ConversationPanel', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    __resetConversationThreadsForTests()
    useAppStore.setState({
      tabs: [
        { id: 'tab-1', label: 'Local', type: 'local' },
        { id: 'tab-2', label: 'Other', type: 'local' },
      ],
      activeTabId: 'tab-1',
    })
  })

  it('settles a tab thread when that tab closes and keeps the others', () => {
    const first = threadForTab('tab-1')
    const second = threadForTab('tab-2')
    useAppStore.getState().removeTab('tab-1')
    expect(threadForTab('tab-1')).not.toBe(first)
    expect(threadForTab('tab-2')).toBe(second)
  })

  it('sends a chat turn and keeps the answer in the message list', async () => {
    render(
      <ConversationPanel
        runner={runner()}
        profiles={[profile]}
        available
        selectedText={null}
        sessionId="tab-1"
        backendSessionId="ssh-1"
        hostId="host-1"
        sshSessionId="ssh-1"
        hostLabel="Host"
        onClose={() => undefined}
        original={<div data-testid="original-tools" />}
      />,
    )
    expect(screen.getByTestId('ai-dock')).toBeTruthy()
    const input = screen.getByLabelText(/message or ask/i)
    fireEvent.change(input, { target: { value: 'What is this?' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => {
      expect(screen.getByText('hello from the model')).toBeTruthy()
    })
    expect(screen.getByText('What is this?')).toBeTruthy()
  })
})
