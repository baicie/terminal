import type { AiRun } from '../ai-run-state'
import type { AiRunner } from '../ai-runner'
import { buildContext } from '../context-review'
import { createHashOf } from '../content-hash'
import type { ModelProfilePublic } from '../model-profile'
import {
  getLiveResourceState,
  subscribeLiveResource,
} from '@/features/genui/live-resource'
import {
  getLiveTrace,
  subscribeLiveTrace,
} from '@/features/genui/live-trace'
import {
  buildChatText,
  conversationOwnerKey,
  phaseFor,
  readingFromLive,
  readingTime,
  selectReferences,
} from './model'
import { traceIsCommit, traceMatches, tracePatch } from './trace'
import type {
  ConversationAction,
  ConversationState,
  ConversationTurn,
  ResourceReading,
} from './types'

export interface ConversationRuntime {
  runner: AiRunner
  profile: ModelProfilePublic | null
  hostId: string | null
  tabId: string | null
  backendSessionId: string | null
  hostLabel: string | null
  selectedText: string | null
}

const MAX_TURNS = 50

export class ConversationThread {
  private listeners = new Set<() => void>()
  private value: ConversationState = {
    turns: [],
    draft: '',
    quoted: null,
    omitRefs: false,
    activeId: null,
  }
  private key = ''
  private sequence = 0
  private runtime: ConversationRuntime | null = null
  private subscribedRunner: AiRunner | null = null
  private unsubscribeRunner: (() => void) | null = null

  snapshot = (): ConversationState => this.value

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  bind(runtime: ConversationRuntime): void {
    const next = conversationOwnerKey(runtime.tabId, runtime.backendSessionId)
    if (this.key !== next) {
      this.stop()
      this.key = next
      this.patch({ quoted: null, omitRefs: false })
    }
    this.runtime = runtime
    this.subscribeRunner(runtime.runner)
  }

  draft(draft: string): void {
    this.patch({ draft })
  }

  quote(id: number, prompt: string): void {
    this.patch({
      quoted: id,
      omitRefs: false,
      draft: this.value.draft || prompt,
    })
  }

  removeRefs(): void {
    this.patch({ quoted: null, omitRefs: true })
  }

  stop(): void {
    const id = this.value.activeId
    if (id === null) return
    this.runtime?.runner.cancel()
    if (!this.runtime?.runner.current().runId) {
      this.updateTurn(id, { status: 'stopped' })
      this.patch({ activeId: null })
    }
  }

  clear(): void {
    this.stop()
    this.patch({ turns: [], quoted: null, omitRefs: false })
  }

  async send(question: string, action: ConversationAction): Promise<void> {
    if (this.value.activeId !== null) return
    const text = question.trim()
    if (action === 'chat' && text.length === 0) return
    const runtime = this.runtime
    const id = ++this.sequence
    const refs =
      action === 'chat' ? this.references(text) : ([] as ResourceReading[])
    const turn: ConversationTurn = {
      id,
      runId: '',
      owner: this.key,
      question: text || question,
      answer: '',
      action,
      status: 'requested',
      references: refs.map(readingTime),
    }
    const turns = [...this.value.turns, turn].slice(-MAX_TURNS)
    this.patch({ turns, activeId: id, draft: '', quoted: null, omitRefs: false })
    if (!runtime?.profile) {
      this.fail(id, 'Choose a model profile before sending.')
      return
    }
    const prompt =
      action === 'chat'
        ? buildChatText(
            text,
            this.value.turns.filter(turn => turn.owner === this.key),
            refs,
            runtime.selectedText,
          )
        : text
    const built = buildContext({
      kind: 'output',
      action,
      hostId: runtime.hostId,
      sessionId: runtime.tabId,
      backendSessionId: runtime.backendSessionId,
      text: prompt,
      approved: false,
    })
    if (!built.ok) {
      this.fail(id, 'This message is too large to send.')
      return
    }
    try {
      const digest = await createHashOf(built.context.text)
      if (this.value.activeId !== id) return
      const context = {
        ...built.context,
        contentSha256: digest,
        approved: true,
        destination: {
          profileId: runtime.profile.id,
          endpoint: runtime.profile.endpoint,
          modelId: runtime.profile.modelId,
        },
      }
      const result = await runtime.runner.start({
        action,
        profile: runtime.profile,
        context,
      })
      if (this.value.activeId !== id) return
      if (!result.ok) {
        this.fail(id, result.message)
        return
      }
      this.updateTurn(id, {
        runId:
          this.value.turns.find(item => item.id === id)?.runId ||
          result.runId,
        status: action === 'inspect-server-resource' ? 'reading' : 'writing',
      })
    } catch (error) {
      this.fail(id, error instanceof Error ? error.message : String(error))
    }
  }

  private subscribeRunner(runner: AiRunner): void {
    if (this.subscribedRunner === runner) return
    this.unsubscribeRunner?.()
    this.subscribedRunner = runner
    this.unsubscribeRunner = runner.subscribe(run => this.onRun(run))
    subscribeLiveResource(() => this.onLive())
    subscribeLiveTrace(() => this.onTrace())
  }

  private onRun(run: AiRun): void {
    const turn = this.activeTurn()
    if (!turn) return
    if (!turn.runId && run.runId) this.updateTurn(turn.id, { runId: run.runId })
    const current = this.value.turns.find(item => item.id === turn.id)
    if (!current || run.runId !== current.runId) return
    const status = phaseFor(run, current)
    this.updateTurn(current.id, {
      answer: run.text,
      status,
      ...(run.failure ? { failure: run.failure } : {}),
    })
    if (current.action === 'inspect-server-resource') this.captureLive(current.id)
    if (status === 'done' || status === 'stopped' || status === 'failed') {
      this.patch({ activeId: null })
    }
  }

  private onLive(): void {
    const turn = this.activeTurn()
    if (!turn || turn.action !== 'inspect-server-resource') return
    this.captureLive(turn.id)
  }

  private captureLive(id: number): void {
    const turn = this.value.turns.find(item => item.id === id)
    if (!turn) return
    const live = getLiveResourceState()
    if (
      !live ||
      conversationOwnerKey(live.owner.tabId, live.owner.backendSessionId) !==
        turn.owner
    ) {
      return
    }
    const sample = readingFromLive(
      live,
      this.runtime?.hostLabel ?? live.target.hostLabel,
    )
    this.updateTurn(id, {
      sample,
      status: turn.status === 'done' ? 'done' : 'writing',
      tool: turn.tool
        ? {
            ...turn.tool,
            status: 'succeeded',
            finishedAt: turn.tool.finishedAt ?? Date.now(),
            summary: `${live.snapshot.platform ?? 'host'} · ${readingTime(sample)}`,
          }
        : undefined,
    })
  }

  private onTrace(): void {
    const turn = this.activeTurn()
    if (!turn || turn.action !== 'inspect-server-resource') return
    const event = getLiveTrace().at(-1)
    if (!event) return
    if (!traceMatches(turn, event)) return
    const patch = tracePatch(turn, event, this.runtime?.hostLabel ?? null)
    if (patch) this.updateTurn(turn.id, patch)
    if (traceIsCommit(event)) this.captureLive(turn.id)
  }

  references(question: string): ResourceReading[] {
    return selectReferences(
      this.value.turns.filter(turn => turn.owner === this.key),
      question,
      this.value.quoted,
      this.value.omitRefs,
    )
  }

  private activeTurn(): ConversationTurn | null {
    if (this.value.activeId === null) return null
    return this.value.turns.find(turn => turn.id === this.value.activeId) ?? null
  }

  private fail(id: number, message: string): void {
    this.updateTurn(id, {
      status: 'failed',
      failure: { kind: 'bad-response', message },
    })
    this.patch({ activeId: null })
  }

  private updateTurn(id: number, patch: Partial<ConversationTurn>): void {
    this.patch({
      turns: this.value.turns.map(turn => (turn.id === id ? { ...turn, ...patch } : turn)),
    })
  }

  private patch(patch: Partial<ConversationState>): void {
    this.value = { ...this.value, ...patch }
    for (const listener of this.listeners) {
      try {
        listener()
      } catch {
        // A broken consumer must not stop the thread.
      }
    }
  }
}
