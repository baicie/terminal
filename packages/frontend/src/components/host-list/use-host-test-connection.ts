import type { Host } from '@/types'
import { useCallback, useEffect, useRef, useState } from 'react'
import { generatePrefixedId } from '@/utils/id'
import { learnSshHostKey } from '@/features/terminal/services/ssh-host-key'
import { terminalSessionTransport } from '@/features/terminal/services/terminal-session-transport'
import type { HostFormState } from './host-dialog-advanced-fields'
import {
  type HostTestConnectionState,
  redactTestConnectionError,
  testConnectionSignature,
  validateTestConnection,
  type TestConnectionHostKeyPrompt,
  type TestConnectionPhase,
  type TestConnectionPins,
} from './test-connection-contract'
import { runTestConnectionAttempt } from './test-connection'

interface Options {
  open: boolean
  form: HostFormState
  host?: Host | null
  jumpHost?: Host
}

interface ActiveAttempt {
  attemptId: string
  generation: number
  draft: HostFormState
  existingHost?: Host | null
  jumpHost?: Host
  signature: string
}

function addPromptPin(
  prompt: TestConnectionHostKeyPrompt,
  pins: TestConnectionPins,
): TestConnectionPins {
  return prompt.role === 'jump'
    ? { ...pins, expectedJumpHostKey: prompt.probe.publicKey }
    : { ...pins, expectedHostKey: prompt.probe.publicKey }
}

function nextPhase(prompt: TestConnectionHostKeyPrompt): TestConnectionPhase {
  return prompt.role === 'jump' ? 'host-key' : 'connecting'
}

export function useHostTestConnection({ open, form, host, jumpHost }: Options) {
  const [state, setState] = useState<HostTestConnectionState>({
    status: 'idle',
  })
  const [savingHostKey, setSavingHostKey] = useState(false)
  const generationRef = useRef(0)
  const activeRef = useRef<ActiveAttempt | null>(null)
  const elapsedBaseRef = useRef(0)
  const resumedAtRef = useRef<number | null>(null)
  const signature = testConnectionSignature(form, host, jumpHost)
  const signatureRef = useRef(signature)
  signatureRef.current = signature

  const currentElapsed = useCallback(() => {
    const resumedAt = resumedAtRef.current
    return Math.max(
      0,
      elapsedBaseRef.current +
        (resumedAt === null ? 0 : performance.now() - resumedAt),
    )
  }, [])

  const pauseElapsed = useCallback(() => {
    const elapsed = currentElapsed()
    elapsedBaseRef.current = elapsed
    resumedAtRef.current = null
    return elapsed
  }, [currentElapsed])

  const invalidate = useCallback(
    (showIdle: boolean, updateReactState = true) => {
      generationRef.current += 1
      const attemptId = activeRef.current?.attemptId
      activeRef.current = null
      elapsedBaseRef.current = 0
      resumedAtRef.current = null
      if (updateReactState) setSavingHostKey(false)
      if (attemptId) {
        void terminalSessionTransport
          .cancelConnection(attemptId)
          .catch(() => undefined)
      }
      if (showIdle) setState({ status: 'idle' })
    },
    [],
  )

  const execute = useCallback(
    async (
      active: ActiveAttempt,
      pins: TestConnectionPins,
      phase: TestConnectionPhase,
      initialElapsedMs = 0,
    ) => {
      elapsedBaseRef.current = initialElapsedMs
      resumedAtRef.current = performance.now()
      setState({
        status: 'running',
        phase,
        elapsedMs: initialElapsedMs,
      })

      const outcome = await runTestConnectionAttempt({
        draft: active.draft,
        existingHost: active.existingHost,
        jumpHost: active.jumpHost,
        attemptId: active.attemptId,
        pins,
        onPhase: next => {
          if (generationRef.current !== active.generation) return
          setState(previous =>
            previous.status === 'running'
              ? { ...previous, phase: next, elapsedMs: currentElapsed() }
              : previous,
          )
        },
        isCancelled: () => generationRef.current !== active.generation,
      })

      if (generationRef.current !== active.generation) return
      if (signatureRef.current !== active.signature) return

      const elapsedMs = pauseElapsed()
      const stillActive = activeRef.current?.generation === active.generation

      if (outcome.kind === 'host-key-prompt') {
        setState({
          status: 'host-key',
          prompt: outcome.prompt,
          pins: outcome.prompt.pins,
          elapsedMs,
        })
        return
      }
      if (outcome.kind === 'host-key-changed') {
        if (stillActive) activeRef.current = null
        setState({
          status: 'host-key-changed',
          prompt: outcome.prompt,
          elapsedMs,
        })
        return
      }
      if (stillActive) activeRef.current = null
      if (outcome.kind === 'success') {
        setState({ status: 'success', elapsedMs })
        return
      }
      if (outcome.kind === 'cancelled') {
        setState({ status: 'cancelled', elapsedMs })
        return
      }
      if (outcome.kind === 'timeout') {
        setState({ status: 'timeout', elapsedMs })
        return
      }
      if (outcome.kind === 'cleanup-error') {
        setState({
          status: 'cleanup-error',
          error: redactTestConnectionError(outcome.error, [
            active.draft.password,
            active.draft.privateKey,
          ]),
          elapsedMs,
        })
        return
      }
      setState({
        status: 'error',
        error: redactTestConnectionError(outcome.error, [
          active.draft.password,
          active.draft.privateKey,
        ]),
        elapsedMs,
      })
    },
    [currentElapsed, pauseElapsed],
  )

  const start = useCallback(() => {
    const validation = validateTestConnection(form, host, jumpHost)
    if (validation) {
      invalidate(false)
      setState({ status: 'validation-error', validation })
      return
    }

    invalidate(false)
    const generation = generationRef.current
    const active: ActiveAttempt = {
      attemptId: generatePrefixedId('test-connection'),
      generation,
      draft: { ...form },
      existingHost: host,
      jumpHost,
      signature,
    }
    activeRef.current = active
    void execute(active, {}, 'host-key')
  }, [execute, form, host, invalidate, jumpHost, signature])

  const trustOnce = useCallback(() => {
    if (state.status !== 'host-key') return
    const active = activeRef.current
    if (!active) return
    const pins = addPromptPin(state.prompt, state.pins)
    void execute(active, pins, nextPhase(state.prompt), state.elapsedMs)
  }, [execute, state])

  const trustAndSave = useCallback(async () => {
    if (state.status !== 'host-key' || savingHostKey) return
    const active = activeRef.current
    if (!active) return
    const generation = active.generation
    const prompt = state.prompt
    const pins = addPromptPin(prompt, state.pins)
    setSavingHostKey(true)
    try {
      await learnSshHostKey(
        prompt.probe.host,
        prompt.probe.port,
        prompt.probe.publicKey,
      )
      if (generationRef.current !== generation) return
      setSavingHostKey(false)
      await execute(active, pins, nextPhase(prompt), pauseElapsed())
    } catch (error) {
      if (generationRef.current !== generation) return
      const elapsedMs = pauseElapsed()
      activeRef.current = null
      setSavingHostKey(false)
      setState({
        status: 'error',
        error: redactTestConnectionError(error, []),
        elapsedMs,
      })
    }
  }, [execute, pauseElapsed, savingHostKey, state])

  const cancel = useCallback(() => {
    const elapsedMs = pauseElapsed()
    invalidate(false)
    setState({ status: 'cancelled', elapsedMs })
  }, [invalidate, pauseElapsed])

  const previousSignatureRef = useRef(signature)
  useEffect(() => {
    if (previousSignatureRef.current === signature) return
    previousSignatureRef.current = signature
    invalidate(true)
  }, [invalidate, signature])

  useEffect(() => {
    if (open) return
    invalidate(true)
  }, [invalidate, open])

  useEffect(
    () => () => {
      invalidate(false, false)
    },
    [invalidate],
  )

  useEffect(() => {
    if (state.status !== 'running') return
    const timer = setInterval(() => {
      setState(previous =>
        previous.status === 'running'
          ? { ...previous, elapsedMs: currentElapsed() }
          : previous,
      )
    }, 100)
    return () => clearInterval(timer)
  }, [currentElapsed, state.status])

  return {
    state,
    savingHostKey,
    start,
    trustOnce,
    trustAndSave,
    cancel,
  }
}
