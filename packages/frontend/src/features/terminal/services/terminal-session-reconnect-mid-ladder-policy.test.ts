// DDQ16 — a reconnect policy saved *while a ladder is walking* must reach the next rung.
//
// ## What the audit found
//
// The manager's own class comment claimed "a ladder already walking reads
// `this.policies.get()` fresh each time, so a mid-ladder change is honoured from the
// attempt after the one in flight." The code did not do that: `run()` read the holder once
// before calling `runReconnectLadder` and the loop held that object for every rung.
//
// That claim is the one a reader would use to answer DDQ16's last question ("进行中的
// reconnect ladder 是否按照已明确的策略处理变更"), so it is tested against observable
// attempts rather than against the comment.
//
// ## Why the policy is replaced from inside `sleep`
//
// The replacement has to land *between* rungs. `sleep` is the only point in the loop the
// test owns, so the change is written there — which is also the honest user story: a
// person saves the settings page while a retry is already backing off.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const eventHandlers = new Map<string, (event: { payload: unknown }) => void>()

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(
    async (name: string, handler: (event: { payload: unknown }) => void) => {
      eventHandlers.set(name, handler)
      return () => eventHandlers.delete(name)
    },
  ),
}))

vi.mock('./terminal-launcher', () => ({
  startTerminalShell: vi.fn(async () => 'session-1'),
}))

vi.mock('./terminal-session-transport', () => ({
  terminalSessionTransport: {
    write: vi.fn(async () => {}),
    writeRaw: vi.fn(async () => {}),
    resize: vi.fn(async () => {}),
    ackOutput: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    cancelConnection: vi.fn(async () => {}),
  },
}))

vi.mock('./serial', () => ({
  serialService: { disconnect: vi.fn(async () => {}) },
}))

import { startTerminalShell } from './terminal-launcher'
import {
  TerminalSessionManager,
  type TerminalSessionSnapshot,
} from './terminal-session-manager'

const remoteRequest = {
  tabId: 'mid-ladder-policy',
  tabType: 'remote' as const,
  cols: 80,
  rows: 24,
}

const transientFailure = () => ({
  type: 'connection_failed',
  message: 'connection failed: connection refused',
})

function attachWith(manager: TerminalSessionManager) {
  const states: TerminalSessionSnapshot[] = []
  const binding = manager.attach(remoteRequest, {
    onOutput: () => {},
    onState: state => states.push(state),
  })
  return { binding, states }
}

beforeEach(() => {
  eventHandlers.clear()
  vi.mocked(startTerminalShell).mockReset()
  vi.mocked(startTerminalShell).mockResolvedValue('session-1')
})

afterEach(() => {
  vi.useRealTimers()
})

describe('DDQ16 — a policy saved mid-ladder reaches the next rung', () => {
  it('walks the new backoff after the change, not the one it started with', async () => {
    /*
     * The ladder starts at 5 ms and is replaced with 40 ms during its first backoff.
     * Before the fix the recorded series was `[5, 10, 20]` — every rung used the policy
     * read at the top. After it, the second rung is computed from the replaced policy.
     *
     * `maxAttempts` is fixed at 3 in the replacement too, so the attempt budget cannot
     * be what explains the difference; only the delay can.
     */
    const delays: number[] = []
    const manager = new TerminalSessionManager({
      baseDelayMs: 5,
      maxAttempts: 3,
      jitter: (delayMs: number) => delayMs,
      sleep: async (delayMs: number) => {
        delays.push(delayMs)
        if (delays.length === 1) {
          // Saved while the first retry is backing off.
          manager.setReconnectPolicy({
            baseDelayMs: 40,
            maxAttempts: 3,
            jitter: (value: number) => value,
            sleep: async (next: number) => {
              delays.push(next)
            },
          })
        }
      },
    })
    vi.mocked(startTerminalShell).mockRejectedValue(transientFailure())

    const { states } = attachWith(manager)
    await vi.waitFor(() => expect(states.at(-1)?.status).toBe('error'))

    expect(delays).toEqual([5, 80, 160])
  })

  it('publishes the new backoff as the pending wait', async () => {
    /*
     * `nextRetryAt` is what the pane counts down. A rung that scheduled its wait from
     * the stale policy would show the old countdown while the sleep it awaits is the
     * new one — a number the user can see disagreeing with reality.
     */
    const scheduled: number[] = []
    const manager = new TerminalSessionManager({
      baseDelayMs: 7,
      maxAttempts: 2,
      jitter: (delayMs: number) => delayMs,
      sleep: async () => {
        manager.setReconnectPolicy({
          baseDelayMs: 33,
          maxAttempts: 2,
          jitter: (value: number) => value,
          sleep: async () => {},
          // `set()` replaces every field, so `now` must be carried too — the same rule
          // the settings page's `applyReconnectSettings` relies on (it passes only the
          // two numbers, and gets the shipped clock/policy for the rest).
          now: () => 1_000,
        })
      },
      now: () => 1_000,
    })
    vi.mocked(startTerminalShell).mockRejectedValue(transientFailure())

    const { states } = attachWith(manager)
    await vi.waitFor(() => expect(states.at(-1)?.status).toBe('error'))

    for (const state of states) {
      if (state.nextRetryAt !== undefined) {
        scheduled.push(state.nextRetryAt - 1_000)
      }
    }
    /*
     * First rung used 7. The second was computed *after* the replacement, so it is
     * `33 × 2^(2-1)` = 66 — base 33 at rung 2, not the rung-1 value 33 and not the
     * stale 7 × 2 = 14.
     */
    expect(scheduled).toEqual([7, 66])
  })

  it('keeps the attempt budget the ladder started with', async () => {
    /*
     * The deliberate half of the contract: a delay may change mid-ladder, a *budget* may
     * not. If the attempt count were re-read, a user who raised it from 2 to 9 during a
     * ladder would make the number the ladder finally reports depend on when the write
     * landed — and the ladder would report `attempts: 9` for a failure that got two.
     */
    const manager = new TerminalSessionManager({
      maxAttempts: 2,
      jitter: (delayMs: number) => delayMs,
      sleep: async () => {
        manager.setReconnectPolicy({
          maxAttempts: 9,
          jitter: (value: number) => value,
          sleep: async () => {},
        })
      },
    })
    vi.mocked(startTerminalShell).mockRejectedValue(transientFailure())

    const { states } = attachWith(manager)
    await vi.waitFor(() => expect(states.at(-1)?.status).toBe('error'))

    expect(states.at(-1)?.attempts).toBe(2)
    // One initial connection + the two attempts the ladder was started with.
    expect(vi.mocked(startTerminalShell).mock.calls.length).toBe(3)
  })
})
