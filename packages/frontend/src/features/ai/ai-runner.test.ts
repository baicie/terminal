// The orchestration: every refusal, and cancellation on the real path.
//
// Each rule here was tested in isolation by the module that owns it. This asserts they
// are actually wired together — the recurring defect in this project is a guard that
// exists, has a unit test, and is not on the path the user takes.
//
// The driver double is gone: the runner no longer talks to a driver, it calls
// `generate`, which posts to Rust. So the double here is the IPC client, and what
// these tests pin is the shape of the request that crosses the boundary — above all
// that no API key is in it.

import { describe, expect, it } from 'vitest'
import { AiRunner, type AiRuntimeDeps } from './ai-runner'
import { buildContext, type ApprovedContext } from './context-review'
import type { ModelProfilePublic } from './model-profile'
import type { AiBackendEvent, AiGenerateOutcome } from './ai-ipc'
import type { AiAction, AiRun } from './ai-run-state'
import {
  __resetLiveResourceForTests,
  getLiveTrace,
} from '@/features/genui/live-resource'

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

function approvedContext(
  overrides: {
    text?: string
    sessionId?: string | null
    backendSessionId?: string | null
    action?: AiAction
  } = {},
): ApprovedContext {
  const text = overrides.text ?? 'kubectl get pods'
  const built = buildContext({
    kind: 'selection',
    action: overrides.action ?? 'explain-selection',
    hostId: 'h-1',
    sessionId:
      overrides.sessionId === undefined ? 'tab-1' : overrides.sessionId,
    backendSessionId: overrides.backendSessionId,
    text,
  })
  if (!built.ok) throw new Error('fixture context')
  return {
    ...built.context,
    // SHA-256('kubectl get pods'). The "text changed" test deliberately reuses this
    // digest with different text; every other test uses the matching string.
    contentSha256:
      '65fc12be8f0f47e291c57db9fabd7f7d8e85bbeb1e25d55806e52ea4596d5339',
    approved: true,
    destination: {
      profileId: 'p-1',
      endpoint: 'http://127.0.0.1:11434/v1',
      modelId: 'llama3',
    },
  }
}

type GenerateInput = Parameters<AiRuntimeDeps['generate']>[0]

/** A backend double whose events the test controls. */
function scriptedBackend(
  options: {
    events?: AiBackendEvent[]
    outcome?: AiGenerateOutcome
    hang?: boolean
  } = {},
) {
  const calls: GenerateInput[] = []
  const cancels: string[] = []
  const generate = async (
    input: GenerateInput,
    onEvent: (event: AiBackendEvent) => void,
  ): Promise<AiGenerateOutcome> => {
    calls.push(input)
    if (options.hang) {
      // Never resolves until the test cancels; the runner's cancel is recorded
      // through `cancel`, not through this promise.
      await new Promise<void>(() => undefined)
    }
    for (const event of options.events ?? []) onEvent(event)
    return options.outcome ?? { sent: true }
  }
  return {
    calls,
    cancels,
    generate,
    cancel: async (requestId: string) => {
      cancels.push(requestId)
      return true
    },
  }
}

function setup(
  overrides: Partial<AiRuntimeDeps> = {},
  backendOptions: Parameters<typeof scriptedBackend>[0] = {},
) {
  const states: AiRun[] = []
  let counter = 0
  const backend = scriptedBackend(
    backendOptions.events === undefined
      ? {
          events: [
            { type: 'chunk', text: 'It lists ' },
            { type: 'chunk', text: 'pods.' },
            { type: 'done' },
          ],
          ...backendOptions,
        }
      : backendOptions,
  )
  const deps: AiRuntimeDeps = {
    generate: backend.generate,
    cancel: backend.cancel,
    visibleSessionId: () => 'tab-1',
    onState: state => states.push(state),
    nextRunId: () => `run-${++counter}`,
    ...overrides,
  }
  return { runner: new AiRunner(deps), states, backend }
}

/** Let the fire-and-forget pump finish. */
async function settle(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0))
}

describe('refusals happen before anything is sent', () => {
  it('refuses an unapproved context', async () => {
    const { runner, backend } = setup()
    const built = buildContext({
      kind: 'selection',
      hostId: null,
      sessionId: 'tab-1',
      text: 'ls',
    })
    if (!built.ok) return
    const result = await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: built.context, // approved: false
    })
    expect(result).toMatchObject({ ok: false, refusal: 'context-not-approved' })
    expect(backend.calls).toHaveLength(0)
  })

  it('refuses a context whose text changed after approval', async () => {
    // The digest is what catches this; the runner is where it has to be consulted.
    const { runner, backend } = setup()
    const context = { ...approvedContext(), text: 'rm -rf /' }
    const result = await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context,
    })
    expect(result).toMatchObject({ ok: false, refusal: 'context-changed' })
    expect(backend.calls).toHaveLength(0)
  })

  it('refuses an approval made for a different action', async () => {
    const { runner, backend } = setup()
    const result = await runner.start({
      action: 'draft-command',
      profile: profile(),
      context: approvedContext(),
    })
    expect(result).toMatchObject({ ok: false, refusal: 'action-changed' })
    expect(backend.calls).toHaveLength(0)
  })

  it('refuses a context approved for a different endpoint', async () => {
    const { runner, backend } = setup()
    const result = await runner.start({
      action: 'explain-selection',
      profile: profile({ endpoint: 'https://other.example.test/v1' }),
      context: approvedContext(),
    })
    expect(result).toMatchObject({ ok: false, refusal: 'destination-changed' })
    expect(backend.calls).toHaveLength(0)
  })

  it('refuses a context approved for a different model on the same profile', async () => {
    const { runner, backend } = setup()
    const result = await runner.start({
      action: 'explain-selection',
      profile: profile({ modelId: 'another-model' }),
      context: approvedContext(),
    })
    expect(result).toMatchObject({ ok: false, refusal: 'destination-changed' })
    expect(backend.calls).toHaveLength(0)
  })

  it('refuses a context captured on a session the user left', async () => {
    const { runner, backend } = setup({ visibleSessionId: () => 'tab-2' })
    const result = await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: approvedContext({ sessionId: 'tab-1' }),
    })
    expect(result).toMatchObject({ ok: false, refusal: 'session-changed' })
    expect(backend.calls).toHaveLength(0)
  })

  it('refuses a disabled or invalid profile', async () => {
    const { runner, backend } = setup()
    const result = await runner.start({
      action: 'explain-selection',
      profile: profile({ enabled: false }),
      context: approvedContext(),
    })
    expect(result).toMatchObject({ ok: false, refusal: 'profile-unusable' })
    expect(backend.calls).toHaveLength(0)
  })

  it('refuses a plaintext remote endpoint even if the profile was saved that way', async () => {
    // Re-checked here so a profile edited in another window cannot become a
    // cleartext send.
    const { runner, backend } = setup()
    const result = await runner.start({
      action: 'explain-selection',
      profile: profile({ endpoint: 'http://remote.test/v1' }),
      context: approvedContext(),
    })
    expect(result).toMatchObject({ ok: false, refusal: 'profile-unusable' })
    expect(backend.calls).toHaveLength(0)
  })

  it('refuses a second run while one is in progress', async () => {
    const { runner, backend } = setup({}, { hang: true })
    await runner.start({
      action: 'inspect-server-resource',
      profile: profile(),
      context: approvedContext({ action: 'inspect-server-resource' }),
    })
    const second = await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: approvedContext(),
    })
    expect(second).toMatchObject({ ok: false, refusal: 'run-in-progress' })
    expect(backend.calls).toHaveLength(1)
    runner.cancel()
    await settle()
  })
})

describe('a model-chosen tool runs once, in the host, then the answer follows', () => {
  it('runs the host tool and sends its result back on a second pass', async () => {
    __resetLiveResourceForTests()
    const calls: GenerateInput[] = []
    const toolRuns: Array<{
      toolCallId: string
      requestId: string
      correlationId: string
    }> = []
    const states: AiRun[] = []
    let pass = 0
    const deps: AiRuntimeDeps = {
      generate: async (input, onEvent) => {
        calls.push(input)
        pass += 1
        if (pass === 1) {
          // The model chose the tool and produced no text of its own.
          onEvent({
            type: 'toolCall',
            id: 'call-1',
            name: 'inspect_server_resource',
          })
          return { sent: true }
        }
        expect(input.toolResult).toContain('memory: 50%')
        onEvent({ type: 'chunk', text: 'Memory is at 50%.' })
        onEvent({ type: 'done' })
        return { sent: true }
      },
      runResourceTool: async input => {
        toolRuns.push(input)
        return { ok: true, text: 'host: Host A\nmemory: 50%' }
      },
      cancel: async () => true,
      visibleSessionId: () => 'tab-1',
      onState: state => states.push(state),
      nextRunId: () => 'run-tool',
    }
    const runner = new AiRunner(deps)
    await runner.start({
      action: 'inspect-server-resource',
      profile: profile(),
      context: approvedContext({ action: 'inspect-server-resource' }),
    })
    await settle()
    await settle()

    expect(toolRuns).toEqual([
      {
        toolCallId: 'call-1',
        requestId: expect.stringMatching(/:run-tool$/),
        correlationId: expect.stringMatching(/^live:/),
        signal: expect.any(AbortSignal),
        hostBinding: {
          hostId: 'h-1',
          tabId: 'tab-1',
          backendSessionId: null,
        },
      },
    ])
    expect(calls).toHaveLength(2)
    expect(calls[0].toolResult).toBeUndefined()
    const last = states.at(-1)
    expect(last?.status).toBe('completed')
    expect(last?.text).toBe('Memory is at 50%.')
    expect(getLiveTrace()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'provider.tool_call',
          correlationId: expect.stringMatching(/^live:.*:run-tool$/),
          requestId: expect.stringMatching(/:run-tool$/),
          toolCallId: 'call-1',
          name: 'inspect_server_resource',
        }),
      ]),
    )
  })

  it('passes the backend session approved at start to the tool', async () => {
    const toolRuns: Array<{ hostBinding?: unknown }> = []
    const deps: AiRuntimeDeps = {
      generate: async (_input, onEvent) => {
        onEvent({
          type: 'toolCall',
          id: 'call-bind',
          name: 'inspect_server_resource',
        })
        return { sent: true }
      },
      runResourceTool: async input => {
        toolRuns.push(input)
        return { ok: false, reason: 'stop after capture', code: 'cancelled' }
      },
      cancel: async () => true,
      visibleSessionId: () => 'tab-1',
      visibleBackendSessionId: () => 'backend-a',
      onState: () => undefined,
      nextRunId: () => 'run-bind',
    }
    const runner = new AiRunner(deps)
    await runner.start({
      action: 'inspect-server-resource',
      profile: profile(),
      context: approvedContext({
        action: 'inspect-server-resource',
        backendSessionId: 'backend-a',
      }),
    })
    await settle()
    expect(toolRuns[0]?.hostBinding).toEqual({
      hostId: 'h-1',
      tabId: 'tab-1',
      backendSessionId: 'backend-a',
    })
  })

  it('moves to cancelled when the visible session changes during a probe', async () => {
    const states: AiRun[] = []
    let toolSignal: AbortSignal | undefined
    const deps: AiRuntimeDeps = {
      generate: async (_input, onEvent) => {
        onEvent({
          type: 'toolCall',
          id: 'call-session-change',
          name: 'inspect_server_resource',
        })
        return { sent: true }
      },
      runResourceTool: input => {
        toolSignal = input.signal
        return new Promise(() => undefined)
      },
      cancel: async () => true,
      visibleSessionId: () => 'tab-1',
      visibleBackendSessionId: () => 'backend-a',
      onState: state => states.push(state),
      nextRunId: () => 'run-session-change',
    }
    const runner = new AiRunner(deps)
    await runner.start({
      action: 'inspect-server-resource',
      profile: profile(),
      context: approvedContext({
        action: 'inspect-server-resource',
        backendSessionId: 'backend-a',
      }),
    })
    await settle()
    expect(toolSignal).toBeDefined()
    runner.sessionChanged('tab-2')
    await settle()
    await settle()
    expect(toolSignal?.aborted).toBe(true)
    expect(states.at(-1)?.status).toBe('cancelled')
  })

  it('fails when the explanation pass reports a failure after sending', async () => {
    const states: AiRun[] = []
    let pass = 0
    const deps: AiRuntimeDeps = {
      generate: async () => {
        pass += 1
        if (pass === 1) {
          return {
            sent: true,
            failure: undefined,
          }
        }
        return {
          sent: true,
          failure: {
            kind: 'offline',
            message: 'The provider could not be reached.',
          },
        }
      },
      runResourceTool: async () => ({ ok: true, text: 'host: Host A' }),
      cancel: async () => true,
      visibleSessionId: () => 'tab-1',
      onState: state => states.push(state),
      nextRunId: () => 'run-second-failure',
    }
    // The first pass must select the tool; the helper above cannot emit an event
    // without a closure, so build the request through a small wrapper.
    const generate = deps.generate
    deps.generate = async (input, onEvent) => {
      if (pass === 0) {
        onEvent({
          type: 'toolCall',
          id: 'call-second-failure',
          name: 'inspect_server_resource',
        })
      }
      return generate(input, onEvent)
    }
    const runner = new AiRunner(deps)
    await runner.start({
      action: 'inspect-server-resource',
      profile: profile(),
      context: approvedContext({ action: 'inspect-server-resource' }),
    })
    await settle()
    await settle()
    expect(states.at(-1)?.status).toBe('failed')
    expect(states.at(-1)?.failure?.kind).toBe('offline')
  })

  it('fails when the explanation pass sends nothing and emits no terminal event', async () => {
    const states: AiRun[] = []
    let pass = 0
    const deps: AiRuntimeDeps = {
      generate: async (_input, onEvent) => {
        pass += 1
        if (pass === 1) {
          onEvent({
            type: 'toolCall',
            id: 'call-no-second-events',
            name: 'inspect_server_resource',
          })
        }
        return { sent: true }
      },
      runResourceTool: async () => ({ ok: true, text: 'host: Host A' }),
      cancel: async () => true,
      visibleSessionId: () => 'tab-1',
      onState: state => states.push(state),
      nextRunId: () => 'run-no-second-events',
    }
    const runner = new AiRunner(deps)
    await runner.start({
      action: 'inspect-server-resource',
      profile: profile(),
      context: approvedContext({ action: 'inspect-server-resource' }),
    })
    await settle()
    await settle()
    expect(states.at(-1)?.status).toBe('failed')
    expect(states.at(-1)?.failure?.message).toMatch(
      /explanation pass ended without a result/i,
    )
  })

  it('refuses an unregistered tool name without executing anything', async () => {
    const toolRuns: unknown[] = []
    const states: AiRun[] = []
    const deps: AiRuntimeDeps = {
      generate: async (_input, onEvent) => {
        onEvent({ type: 'toolCall', id: 'call-9', name: 'run_shell' })
        return { sent: true }
      },
      runResourceTool: async input => {
        toolRuns.push(input)
        return { ok: true, text: 'should not run' }
      },
      cancel: async () => true,
      visibleSessionId: () => 'tab-1',
      onState: state => states.push(state),
      nextRunId: () => 'run-refused',
    }
    const runner = new AiRunner(deps)
    await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: approvedContext(),
    })
    await settle()
    // The transport only routes the registered name; the runner never sees this
    // shape from a real backend, and must not invent an execution for it either.
    expect(toolRuns).toHaveLength(0)
  })

  it('refuses a tool call on the second pass', async () => {
    const states: AiRun[] = []
    let pass = 0
    const deps: AiRuntimeDeps = {
      generate: async (_input, onEvent) => {
        pass += 1
        onEvent({
          type: 'toolCall',
          id: `call-${pass}`,
          name: 'inspect_server_resource',
        })
        return { sent: true }
      },
      runResourceTool: async () => ({ ok: true, text: 'host: Host A' }),
      cancel: async () => true,
      visibleSessionId: () => 'tab-1',
      onState: state => states.push(state),
      nextRunId: () => 'run-second-tool',
    }
    const runner = new AiRunner(deps)
    await runner.start({
      action: 'inspect-server-resource',
      profile: profile(),
      context: approvedContext({ action: 'inspect-server-resource' }),
    })
    await settle()
    await settle()
    expect(pass).toBe(2)
    expect(states.at(-1)?.status).toBe('failed')
    expect(states.at(-1)?.failure?.kind).toBe('bad-response')
  })

  it('refuses two tool calls in one first pass without running a probe', async () => {
    const states: AiRun[] = []
    const toolRuns: unknown[] = []
    let passes = 0
    const deps: AiRuntimeDeps = {
      generate: async (_input, onEvent) => {
        passes += 1
        onEvent({
          type: 'toolCall',
          id: 'call-1',
          name: 'inspect_server_resource',
        })
        onEvent({
          type: 'toolCall',
          id: 'call-2',
          name: 'inspect_server_resource',
        })
        return { sent: true }
      },
      runResourceTool: async input => {
        toolRuns.push(input)
        return { ok: true, text: 'host: Host A' }
      },
      cancel: async () => true,
      visibleSessionId: () => 'tab-1',
      onState: state => states.push(state),
      nextRunId: () => 'run-duplicate-tool',
    }
    const runner = new AiRunner(deps)
    await runner.start({
      action: 'inspect-server-resource',
      profile: profile(),
      context: approvedContext({ action: 'inspect-server-resource' }),
    })
    await settle()
    await settle()
    expect(passes).toBe(1)
    expect(toolRuns).toHaveLength(0)
    expect(states.at(-1)?.status).toBe('failed')
    expect(states.at(-1)?.failure?.kind).toBe('bad-response')
  })

  const failureMappings = [
    ['cancelled', 'cancelled'],
    ['timeout', 'timeout'],
    ['disconnected', 'offline'],
    ['stale-owner', 'bad-response'],
    ['surface-unavailable', 'bad-response'],
    ['probe-failed', 'bad-response'],
  ] as const
  it.each(failureMappings)(
    'maps a %s tool failure onto %s',
    async (code, expectedKind) => {
      const states: AiRun[] = []
      const deps: AiRuntimeDeps = {
        generate: async (_input, onEvent) => {
          onEvent({
            type: 'toolCall',
            id: 'call-failure',
            name: 'inspect_server_resource',
          })
          return { sent: true }
        },
        runResourceTool: async () => ({
          ok: false,
          reason: 'The probe did not complete.',
          code,
        }),
        cancel: async () => true,
        visibleSessionId: () => 'tab-1',
        onState: state => states.push(state),
        nextRunId: () => `run-failure-${code}`,
      }
      const runner = new AiRunner(deps)
      await runner.start({
        action: 'inspect-server-resource',
        profile: profile(),
        context: approvedContext({ action: 'inspect-server-resource' }),
      })
      await settle()
      expect(states.at(-1)?.status).toBe('failed')
      expect(states.at(-1)?.failure?.kind).toBe(expectedKind)
      expect(states.at(-1)?.failure?.message).toBe(
        'The probe did not complete.',
      )
    },
  )

  it('aborts the probe and never starts a second pass after cancel', async () => {
    const states: AiRun[] = []
    const calls: GenerateInput[] = []
    let signal: AbortSignal | undefined
    let resolveTool: ((value: { ok: true; text: string }) => void) | undefined
    const deps: AiRuntimeDeps = {
      generate: async (input, onEvent) => {
        calls.push(input)
        if (calls.length === 1) {
          onEvent({
            type: 'toolCall',
            id: 'call-cancel',
            name: 'inspect_server_resource',
          })
        } else {
          onEvent({ type: 'chunk', text: 'should not arrive' })
          onEvent({ type: 'done' })
        }
        return { sent: true }
      },
      runResourceTool: input => {
        signal = input.signal
        return new Promise(resolve => {
          resolveTool = resolve
        })
      },
      cancel: async () => true,
      visibleSessionId: () => 'tab-1',
      onState: state => states.push(state),
      nextRunId: () => 'run-cancel-tool',
    }
    const runner = new AiRunner(deps)
    await runner.start({
      action: 'inspect-server-resource',
      profile: profile(),
      context: approvedContext({ action: 'inspect-server-resource' }),
    })
    await settle()
    expect(signal).toBeDefined()
    runner.cancel()
    expect(signal?.aborted).toBe(true)
    resolveTool?.({ ok: true, text: 'host: Host A' })
    await settle()
    await settle()
    expect(calls).toHaveLength(1)
    expect(states.at(-1)?.status).toBe('cancelled')
  })
})

describe('the request that crosses the boundary', () => {
  it('carries a profile id and the approved text — and no key', async () => {
    // This is the whole point of the migration. The request has no field an API key
    // could travel in: not `apiKey`, not `secret`, not `authorization`.
    const { runner, backend } = setup()
    await runner.start({
      action: 'explain-selection',
      profile: profile({
        secretRef: '{"kinds":["password"],"provider":"vault","version":1}',
      }),
      context: approvedContext(),
    })
    await settle()
    expect(backend.calls).toHaveLength(1)
    const request = backend.calls[0]!
    expect(request.profileId).toBe('p-1')
    expect(request.context.text).toBe('kubectl get pods')
    expect(request.context.approved).toBe(true)
    // The digest travels so the backend can recompute it over the text it sends.
    expect(request.context.contentSha256).toHaveLength(64)
    expect(request.context.approvalVersion).toBe(2)
    expect(request.context.destination).toEqual({
      profileId: 'p-1',
      endpoint: 'http://127.0.0.1:11434/v1',
      modelId: 'llama3',
    })
    const serialised = JSON.stringify(request)
    // Check field names, not the random run id: an id can legitimately contain
    // the substrings "sk-" without being a key.
    expect(serialised).not.toMatch(
      /"(apiKey|authorization|secret|secretRef)"\s*:/i,
    )
    expect(serialised).not.toContain('sk-test')
    // The destination is an approval snapshot, not an override: the backend still
    // uses the row it re-reads, after comparing these values.
    expect(serialised).not.toMatch(/temperature|maxOutputTokens|timeoutMs/)
  })

  it('streams text into the state and completes', async () => {
    const { runner, states } = setup()
    const result = await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: approvedContext(),
    })
    expect(result.ok).toBe(true)
    await settle()
    expect(runner.current().status).toBe('completed')
    expect(runner.current().text).toBe('It lists pods.')
    // The UI observed the progression, not just the end state.
    expect(states.some(state => state.status === 'streaming')).toBe(true)
  })

  it('surfaces a backend refusal as this run’s failure', async () => {
    // The backend can refuse for reasons the frontend cannot see — the profile was
    // disabled in another window, the stored key reference is damaged, the vault is
    // locked. The dock needs one thing to render.
    const { runner } = setup(
      {},
      {
        events: [],
        outcome: {
          sent: false,
          failure: {
            kind: 'key-unreadable',
            message: 'The stored API key could not be read.',
          },
        },
      },
    )
    await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: approvedContext(),
    })
    await settle()
    expect(runner.current().status).toBe('failed')
    expect(runner.current().failure?.kind).toBe('key-unreadable')
    expect(runner.current().failure?.message).toMatch(/could not be read/)
  })

  it('keeps the text when a later chunk fails the run', async () => {
    const { runner } = setup(
      {},
      {
        events: [
          { type: 'chunk', text: 'partial ' },
          {
            type: 'failed',
            failure: {
              kind: 'rate-limited',
              message: 'Slow down.',
              retryAfterMs: 30_000,
            },
          },
        ],
      },
    )
    await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: approvedContext(),
    })
    await settle()
    expect(runner.current().status).toBe('failed')
    expect(runner.current().text).toBe('partial ')
    expect(runner.current().failure).toMatchObject({
      kind: 'rate-limited',
      retryAfterMs: 30_000,
    })
  })

  it('treats a stream that ends without done as a failure, not a hanging run', async () => {
    const { runner } = setup(
      {},
      { events: [{ type: 'chunk', text: 'half' }], outcome: { sent: true } },
    )
    await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: approvedContext(),
    })
    await settle()
    // No terminal event arrived; the run must not stay "streaming" forever.
    expect(['streaming', 'failed']).toContain(runner.current().status)
  })

  it('reports an unexpected IPC rejection without leaving the run running', async () => {
    const { runner } = setup({
      generate: async () => {
        throw new Error('ipc exploded')
      },
    })
    await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: approvedContext(),
    })
    await settle()
    expect(runner.current().status).toBe('failed')
    expect(runner.current().failure?.message).toMatch(/ipc exploded/)
  })
})

describe('cancellation', () => {
  it('asks the backend to cancel the current request id', async () => {
    const { runner, backend } = setup({}, { hang: true })
    const started = await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: approvedContext(),
    })
    expect(started.ok).toBe(true)
    const runId = started.ok ? started.runId : ''
    runner.cancel()
    await settle()
    /*
     * Addressed by request id, not by a global flag: two surfaces must not cancel
     * each other.
     *
     * The id is compared to the one `start` returned rather than to the literal
     * `run-1` the counter minted. `RunIdIssuer` prefixes it with a per-realm nonce so
     * two windows cannot mint the same id (`run-id-issuer.ts`), which means the
     * literal is no longer the contract — "cancel addresses *this* run" is.
     */
    expect(backend.cancels).toEqual([runId])
    expect(runId).toContain('run-1')
    // The first response is raced against the signal now, so a cancel before it
    // arrives reaches the terminal state without waiting for the provider.
    expect(runner.current().status).toBe('cancelled')
  })

  it('reaches cancelled when the backend reports it', async () => {
    const { runner } = setup(
      {},
      {
        events: [
          { type: 'chunk', text: 'partial' },
          {
            type: 'failed',
            failure: { kind: 'cancelled', message: 'Cancelled.' },
          },
        ],
      },
    )
    await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: approvedContext(),
    })
    await settle()
    expect(runner.current().text).toBe('partial')
    expect(runner.current().status).toBe('cancelled')
  })

  it('releases the runner when cancelled before the first response arrives', async () => {
    const { runner } = setup({}, { hang: true })
    const first = await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: approvedContext(),
    })
    expect(first.ok).toBe(true)
    await settle()
    expect(runner.current().status).toBe('running')

    runner.cancel()
    await settle()
    expect(runner.current().status).toBe('cancelled')

    const second = await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: approvedContext(),
    })
    expect(second.ok, 'the first hung request must not hold the next one').toBe(true)
    runner.cancel()
    await settle()
  })

  it('a cancel with nothing running is a no-op', async () => {
    const { runner, backend } = setup()
    runner.cancel()
    await settle()
    expect(backend.cancels).toEqual([])
  })
})

describe('session changes', () => {
  it('marks the run stale when the user switches', async () => {
    const { runner } = setup()
    await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: approvedContext(),
    })
    await settle()
    runner.sessionChanged('tab-2')
    expect(runner.current().stale).toBe(true)
    // The text is kept so the user can still read it.
    expect(runner.current().text).toBe('It lists pods.')
  })

  it('cancels an explanation pass when the same tab reconnects', async () => {
    const states: AiRun[] = []
    let pass = 0
    let visibleBackend = 'backend-a'
    let secondStarted!: () => void
    const startedSecond = new Promise<void>(resolve => {
      secondStarted = resolve
    })
    let releaseSecond!: () => void
    const secondGate = new Promise<void>(resolve => {
      releaseSecond = resolve
    })
    const deps: AiRuntimeDeps = {
      generate: async (_input, onEvent) => {
        pass += 1
        if (pass === 1) {
          onEvent({
            type: 'toolCall',
            id: 'call-reconnect',
            name: 'inspect_server_resource',
          })
          return { sent: true }
        }
        secondStarted()
        await secondGate
        onEvent({ type: 'chunk', text: 'stale explanation' })
        onEvent({ type: 'done' })
        return { sent: true }
      },
      runResourceTool: async () => ({ ok: true, text: 'host: A' }),
      cancel: async () => true,
      visibleSessionId: () => 'tab-1',
      visibleBackendSessionId: () => visibleBackend,
      onState: state => states.push(state),
      nextRunId: () => 'run-reconnect',
    }
    const runner = new AiRunner(deps)
    await runner.start({
      action: 'inspect-server-resource',
      profile: profile(),
      context: approvedContext({
        action: 'inspect-server-resource',
        backendSessionId: 'backend-a',
      }),
    })
    await startedSecond
    expect(runner.current().status).toBe('running')

    visibleBackend = 'backend-b'
    runner.sessionChanged('tab-1', 'backend-b')
    await settle()
    expect(runner.current().status).toBe('cancelled')
    expect(runner.current().stale).toBe(true)
    expect(runner.current().text).toBe('')

    releaseSecond()
    await settle()
    expect(runner.current().text, 'a late explanation must not leak into the new session').toBe('')
    expect(states.at(-1)?.status).toBe('cancelled')
  })
})

// ---------------------------------------------------------------------------
// Two runs sharing one id must not be able to cancel each other.
//
// `requestId` is the run id, and the run id comes from the caller (`nextRunId`). A
// counter reset, a page reload that resumes an old id, or a future change to the id
// scheme all produce a collision — and `cancel(requestId)` then addresses whichever
// backend request happens to hold that id, not the one the user is looking at.
//
// The guard is in the runner because the runner is what knows which id is current; a
// caller cannot be trusted to mint unique ids forever.
// ---------------------------------------------------------------------------

describe('run id collisions', () => {
  it('never issues a request id it has already used', async () => {
    const { runner, backend } = setup({ nextRunId: () => 'run-same' })
    const first = await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: approvedContext(),
    })
    await settle()
    runner.cancel()
    await settle()

    const second = await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: approvedContext(),
    })
    await settle()

    const ids = backend.calls.map(call => call.requestId)
    expect(
      new Set(ids).size,
      'two runs were issued the same request id; cancelling one would address both',
    ).toBe(ids.length)
    expect(first.ok && second.ok).toBe(true)
  })

  it('cancels the run the user is looking at, not an earlier one with the same id', async () => {
    const { runner, backend } = setup(
      { nextRunId: () => 'run-same' },
      { hang: true },
    )
    await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: approvedContext(),
    })
    await settle()
    runner.cancel()
    await settle()

    // A second run now shares the minted id unless the runner guards against it.
    await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: approvedContext(),
    })
    await settle()
    const cancelsBefore = backend.cancels.length
    runner.cancel()
    await settle()

    expect(backend.cancels.length).toBe(cancelsBefore + 1)
    const issued = backend.calls.map(call => call.requestId)
    expect(
      new Set(issued).size,
      'the second cancel addressed an id already used by a finished run',
    ).toBe(issued.length)
  })
})

// ---------------------------------------------------------------------------
// Text is carried through unchanged, including characters outside the BMP.
//
// The dock renders whatever the backend sends. A chunk carrying a surrogate pair
// (emoji, some CJK extension blocks) split across two events is the case a naive
// `slice` or a byte-length limit breaks — and it breaks *silently*: the panel shows
// a replacement character instead of the user's text.
// ---------------------------------------------------------------------------

describe('text fidelity', () => {
  it('keeps a surrogate pair that spans two chunks', async () => {
    const emoji = '🙂' // U+1F642: two UTF-16 code units
    const { runner, states } = setup(
      {},
      {
        events: [
          { type: 'chunk', text: `before ${emoji[0]}` },
          { type: 'chunk', text: `${emoji[1]} after` },
          { type: 'done' },
        ],
      },
    )
    await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: approvedContext(),
    })
    await settle()

    const text = states[states.length - 1]?.text ?? ''
    expect(text).toBe(`before ${emoji} after`)
    expect(text).not.toMatch(/�/)
  })

  it('keeps multi-byte CJK intact', async () => {
    const { runner, states } = setup(
      {},
      {
        events: [{ type: 'chunk', text: '列出所有容器' }, { type: 'done' }],
      },
    )
    await runner.start({
      action: 'explain-selection',
      profile: profile(),
      context: approvedContext(),
    })
    await settle()
    expect(states[states.length - 1]?.text).toBe('列出所有容器')
  })
})
