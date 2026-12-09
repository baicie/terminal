import { beforeEach, describe, expect, it } from 'vitest'
import { __resetLiveResourceForTests } from '@/features/genui/live-resource'
import { AiRunner, type AiRuntimeDeps } from '../ai-runner'
import type { ModelProfilePublic } from '../model-profile'
import type { GenerateInput } from '../ai-ipc'
import { ConversationThread } from './thread'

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

function settle(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 20))
}

describe('conversation thread', () => {
  beforeEach(() => {
    __resetLiveResourceForTests()
  })

  it('keeps completed turns and sends their history on the next question', async () => {
    const calls: GenerateInput[] = []
    let counter = 0
    const deps: AiRuntimeDeps = {
      generate: async (input, onEvent) => {
        calls.push(input)
        onEvent({ type: 'chunk', text: 'Answer ' + String(calls.length) })
        onEvent({ type: 'done' })
        return { sent: true }
      },
      cancel: async () => true,
      visibleSessionId: () => 'tab-1',
      visibleBackendSessionId: () => 'session-a',
      onState: () => undefined,
      nextRunId: () => `run-${++counter}`,
    }
    const thread = new ConversationThread()
    thread.bind({
      runner: new AiRunner(deps),
      profile,
      hostId: 'host-a',
      tabId: 'tab-1',
      backendSessionId: 'session-a',
      hostLabel: 'Host A',
      selectedText: null,
    })

    await thread.send('first question', 'chat')
    await settle()
    expect(thread.snapshot().turns[0]).toMatchObject({
      question: 'first question',
      answer: 'Answer 1',
      status: 'done',
    })

    await thread.send('second question', 'chat')
    await settle()
    expect(thread.snapshot().turns).toHaveLength(2)
    expect(calls[1]?.context.text).toContain('Conversation history:')
    expect(calls[1]?.context.text).toContain('Answer 1')
    expect(calls[1]?.context.text).toContain('second question')
  })

  it('stops an active run without losing the turn record', async () => {
    const deps: AiRuntimeDeps = {
      generate: () => new Promise(() => undefined),
      cancel: async () => true,
      visibleSessionId: () => 'tab-1',
      visibleBackendSessionId: () => 'session-a',
      onState: () => undefined,
      nextRunId: () => 'run-stop',
    }
    const thread = new ConversationThread()
    thread.bind({
      runner: new AiRunner(deps),
      profile,
      hostId: 'host-a',
      tabId: 'tab-1',
      backendSessionId: 'session-a',
      hostLabel: 'Host A',
      selectedText: null,
    })
    await thread.send('hang', 'chat')
    await settle()
    thread.stop()
    await settle()
    expect(thread.snapshot().turns[0]?.status).toBe('stopped')
  })
})
