/**
 * The React adapter for the AI runner.
 *
 * Three jobs, all thin: load profiles from SQLite, build one runner wired to the
 * backend over IPC, and expose a way to start a run.
 *
 * ## Why one runner for the process
 *
 * Two runners would each hold their own "a run is in progress" state, so the dock could
 * start a second request while the first was streaming — the double-run the runner
 * refuses. One instance, created lazily, mirrors `vaultService` and the extension
 * registry.
 *
 * ## Why there is no key here any more
 *
 * This module used to pass `readKey: () => getProfileSecret(profileId)`; the runner
 * then handed the plaintext key to a `fetch` inside the WebView, which is what the
 * design (§4) forbids. The runner's dependencies now have no way to obtain a key, and
 * the request it sends carries a `profileId` rather than a secret — so the exposure
 * cannot return without changing this file's shape first.
 *
 * Reading the profile *row* here is fine and stays: endpoint, model and limits are
 * configuration, and `secretRef` is a pointer, not a key. Only the key itself moved.
 */

import { useCallback, useEffect, useReducer, useState } from 'react'
import { useAppStore } from '@/store/app'
import { AiRunner } from '@/features/ai/ai-runner'
import { cancelRun, generate, isAvailable } from '@/features/ai/ai-ipc'
import type { ModelProfilePublic } from '@/features/ai/model-profile'
import { listRuntimeProfiles } from '@/service/database/provider-core'
import {
  sessionIdForTab,
  subscribeTerminalSessionIds,
} from '@/features/terminal/services/terminal-session-ids'
import { inspectActiveServerForTool } from '@/features/genui/resource-tool'

export interface AiRuntime {
  runner: AiRunner
  profiles: ModelProfilePublic[]
  /**
   * Whether this build can generate at all.
   *
   * `null` means the availability probe failed or has not finished; it must not be
   * rendered as "AI is disabled", because that would turn a transient backend error
   * into a permanent-looking product state.
   */
  available: boolean | null
  /** True until the first profile load finishes. */
  loading: boolean
  reload(): Promise<void>
}

let runnerSingleton: AiRunner | null = null
let runCounter = 0

function getRunner(): AiRunner {
  if (runnerSingleton) return runnerSingleton
  runnerSingleton = new AiRunner({
    generate: (input, onEvent) => generate(input, onEvent),
    cancel: requestId => cancelRun(requestId),
    // The visible session is the active tab: a result for a tab the user left is
    // marked stale rather than presented as the current one's.
    visibleSessionId: () => useAppStore.getState().activeTabId ?? null,
    // The backend session behind that tab, so a reconnect invalidates an approval that
    // named the previous one. Read from the registry the terminal publishes into.
    visibleBackendSessionId: () => {
      const activeTabId = useAppStore.getState().activeTabId
      return activeTabId ? sessionIdForTab(activeTabId) : null
    },
    /*
     * The model chose the tool; the host decides what it reads.
     *
     * The probe uses the host/tab/backend session bound into the approved request,
     * not whichever tab happens to be active when the model's call arrives. The
     * active-tab read used to make an in-flight request follow a switch; binding it
     * here makes that switch a refusal instead.
     */
    runResourceTool: input => {
      const binding = input.hostBinding
      if (!binding?.backendSessionId) {
        return Promise.resolve({
          ok: false,
          reason: 'The approved SSH session is no longer available.',
          code: 'disconnected',
        })
      }
      return inspectActiveServerForTool({
        ...input,
        hostBinding: {
          ...binding,
          backendSessionId: binding.backendSessionId,
        },
      })
    },
    onState: () => undefined,
    nextRunId: () => `ai-run-${++runCounter}`,
  })
  return runnerSingleton
}

/**
 * The backend session behind a tab, updated on reconnect.
 *
 * The tab id is stable across a drop; the backend id is not. Reading only the tab
 * would make a same-tab reconnect look unchanged to the runner.
 */
function useBackendSessionId(tabId: string | null): string | null {
  const [, forceRender] = useReducer((value: number) => value + 1, 0)
  useEffect(() => subscribeTerminalSessionIds(() => forceRender()), [])
  return tabId ? sessionIdForTab(tabId) : null
}

/** Test-only: drop the singleton so a suite starts with no run in flight. */
export function __resetAiRunnerForTests(): void {
  runnerSingleton = null
  runCounter = 0
}

export function useAiRuntime(): AiRuntime {
  const runner = getRunner()
  const [profiles, setProfiles] = useState<ModelProfilePublic[]>([])
  const [available, setAvailable] = useState<boolean | null>(null)
  const [loading, setLoading] = useState(true)

  const reload = useCallback(async () => {
    try {
      const [nextProfiles, nextAvailable] = await Promise.all([
        listRuntimeProfiles(),
        isAvailable().catch(() => null),
      ])
      setProfiles(nextProfiles)
      setAvailable(nextAvailable)
    } catch {
      // An unreadable profile table must not break the dock: an empty list is a
      // truthful "nothing configured", and the Settings page reports the real error.
      setProfiles([])
      setAvailable(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  /*
   * Tell the runner when the user moves to another tab.
   *
   * ## What this was, and what it cost
   *
   * `AiRunner.sessionChanged` existed, the reducer handled its event, and the only
   * caller anywhere in the repository was a test. Nothing told the runner that the
   * session under an in-flight request had changed, so an answer computed for the host
   * the user was looking at could land after they moved to another one — and the dock
   * would show it against the new tab.
   *
   * The guard on the *send* side (`contextMatchesSession`) refuses to start in that
   * situation. This is the other half: what to do about a run already in flight.
   */
  const activeTabId = useAppStore(state => state.activeTabId)
  const backendSessionId = useBackendSessionId(activeTabId ?? null)
  useEffect(() => {
    runner.sessionChanged(activeTabId ?? null, backendSessionId)
  }, [runner, activeTabId, backendSessionId])

  return { runner, profiles, available, loading, reload }
}
