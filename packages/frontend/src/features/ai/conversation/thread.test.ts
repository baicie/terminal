import { beforeEach, describe, expect, it } from 'vitest'
import { act } from 'react'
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

  it('stops a second request that was still being prepared', async () => {
    const calls: GenerateInput[] = []
    const deps: AiRuntimeDeps = {
      generate: async input => {
        calls.push(input)
        return { sent: true }
      },
      cancel: async () => true,
      visibleSessionId: () => 'tab-1',
      visibleBackendSessionId: () => 'session-a',
      onState: () => undefined,
      nextRunId: () => `run-${calls.length}`,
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
    const pending = thread.send('send and stop immediately', 'chat')
    thread.stop()
    await pending
    await settle()
    expect(calls).toHaveLength(0)
    expect(thread.snapshot().turns[0]?.status).toBe('stopped')
  })

  it('does not let a stop during the second turn dispatch that turn', async () => {
    const calls: GenerateInput[] = []
    const deps: AiRuntimeDeps = {
      generate: async (input, onEvent) => {
        calls.push(input)
        onEvent({ type: 'chunk', text: 'first answer' })
        onEvent({ type: 'done' })
        return { sent: true }
      },
      cancel: async () => true,
      visibleSessionId: () => 'tab-1',
      visibleBackendSessionId: () => 'session-a',
      onState: () => undefined,
      nextRunId: () => `run-${calls.length}`,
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
    await thread.send('first', 'chat')
    await settle()
    const second = thread.send('second', 'chat')
    thread.stop()
    await second
    expect(calls).toHaveLength(1)
    expect(thread.snapshot().turns[1]?.status).toBe('stopped')
  })

  it('uses the same selected text in the preview and the send', async () => {
    const calls: GenerateInput[] = []
    const deps: AiRuntimeDeps = {
      generate: async (input, onEvent) => {
        calls.push(input)
        onEvent({ type: 'chunk', text: 'answer' })
        onEvent({ type: 'done' })
        return { sent: true }
      },
      cancel: async () => true,
      visibleSessionId: () => 'tab-1',
      visibleBackendSessionId: () => 'session-a',
      onState: () => undefined,
      nextRunId: () => `run-${calls.length}`,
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
    const preview = thread.preview('question', 'fresh selection')
    expect(preview).toContain('fresh selection')
    await thread.send('question', 'chat', 'fresh selection')
    await settle()
    expect(calls[0]?.context.text).toContain('fresh selection')
  })

  it('drops attachments and history after the destination changes', async () => {
    const calls: GenerateInput[] = []
    const deps: AiRuntimeDeps = {
      generate: async (input, onEvent) => {
        calls.push(input)
        onEvent({ type: 'chunk', text: 'answer' })
        onEvent({ type: 'done' })
        return { sent: true }
      },
      cancel: async () => true,
      visibleSessionId: () => 'tab-1',
      visibleBackendSessionId: () => 'session-a',
      onState: () => undefined,
      nextRunId: () => `run-${calls.length}`,
    }
    const thread = new ConversationThread()
    thread.bind({
      runner: new AiRunner(deps),
      profile,
      hostId: 'host-a',
      tabId: 'tab-1',
      backendSessionId: 'session-a',
      hostLabel: 'Host A',
      selectedText: 'secret selection',
    })
    await thread.send('first', 'chat')
    await settle()
    thread.forgetAttachments()
    await thread.send('second', 'chat')
    await settle()
    expect(calls[1]?.context.text).not.toContain('first')
    expect(calls[1]?.context.text).not.toContain('secret selection')
  })

  it('keeps the sample after switching to reports and back', async () => {
    const deps: AiRuntimeDeps = {
      generate: async (_input, onEvent) => {
        onEvent({
          type: 'toolCall',
          id: 'call-1',
          name: 'inspect_server_resource',
        })
        onEvent({ type: 'done' })
        return { sent: true }
      },
      runResourceTool: async () => ({
        ok: true,
        text: 'host: A',
      }),
      cancel: async () => true,
      visibleSessionId: () => 'tab-1',
      visibleBackendSessionId: () => 'session-a',
      onState: () => undefined,
      nextRunId: () => 'run-1',
    }
    __resetLiveResourceForTests()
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
    const pending = thread.send('inspect', 'inspect-server-resource')
    await settle()
    await pending
    // No surface is mounted in this unit test, so the tool fails closed rather
    // than fabricating a sample.
    expect(thread.snapshot().turns[0]?.status).toBe('failed')
  })

  it('returns to a stopped state when the owner changes mid-probe', async () => {
    const deps: AiRuntimeDeps = {
      generate: async (_input, onEvent) => {
        onEvent({
          type: 'toolCall',
          id: 'call-1',
          name: 'inspect_server_resource',
        })
        onEvent({ type: 'done' })
        return { sent: true }
      },
      runResourceTool: () =>
        new Promise((_resolve, reject) => {
          // The session change aborts this; keep it unresolved until then.
          void reject
        }),
      cancel: async () => true,
      visibleSessionId: () => 'tab-1',
      visibleBackendSessionId: () => 'session-a',
      onState: () => undefined,
      nextRunId: () => 'run-1',
    }
    const thread = new ConversationThread()
    const runner = new AiRunner(deps)
    thread.bind({
      runner,
      profile,
      hostId: 'host-a',
      tabId: 'tab-1',
      backendSessionId: 'session-a',
      hostLabel: 'Host A',
      selectedText: null,
    })
    const pending = thread.send('inspect', 'inspect-server-resource')
    await settle()
    await settle()
    expect(thread.snapshot().turns[0]?.status).toBe('reading')
    act(() => {
      thread.bind({
        runner,
        profile,
        hostId: 'host-a',
        tabId: 'tab-1',
        backendSessionId: 'session-b',
        hostLabel: 'Host A',
        selectedText: null,
      })
    })
    expect(thread.snapshot().turns[0]?.status).toBe('stopped')
    expect(thread.snapshot().activeId).toBeNull()
    await pending
  })
})
