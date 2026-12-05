import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { LogEntry } from '@/features/app-logs/log-entry'
import { VirtualLogList } from './virtual-log-list'
import {
  VIRTUAL_ROW_HEIGHT,
  VIRTUAL_VIEWPORT_HEIGHT,
  isNearBottom,
  visibleRange,
} from './virtual-log-window'

function entry(index: number): LogEntry {
  return {
    source: 'session',
    id: `line-${index}`,
    observedAt: null,
    hostId: null,
    sessionId: 'session-a',
    level: null,
    summary: `marker ${index}`,
  }
}

describe('L3 — virtual log window', () => {
  it('bounds the DOM for a 10,000-row list', () => {
    const entries = Array.from({ length: 10_000 }, (_, index) => entry(index))
    render(<VirtualLogList entries={entries} />)

    const rendered = screen.getAllByTestId('virtual-log-row')
    expect(rendered.length).toBeGreaterThan(0)
    expect(rendered.length).toBeLessThan(30)
    expect(rendered.length).toBeLessThan(10_000)
  })

  it('computes a bounded range at any scroll offset', () => {
    const range = visibleRange(
      500_000,
      VIRTUAL_VIEWPORT_HEIGHT,
      VIRTUAL_ROW_HEIGHT,
      10_000,
    )
    expect(range.end).toBeLessThanOrEqual(10_000)
    expect(range.end - range.start).toBeLessThan(30)
  })

  it('distinguishes the bottom threshold', () => {
    expect(
      isNearBottom({ scrollTop: 800, clientHeight: 200, scrollHeight: 1000 }),
    ).toBe(true)
    expect(
      isNearBottom({ scrollTop: 100, clientHeight: 200, scrollHeight: 1000 }),
    ).toBe(false)
  })

  it('pauses follow when the user scrolls away and shows new rows', () => {
    const onFollowChange = vi.fn()
    const { rerender } = render(
      <VirtualLogList
        entries={[entry(1), entry(2)]}
        follow
        showFollowControls
        pausedCount={2}
        onFollowChange={onFollowChange}
        onResumeFollow={vi.fn()}
      />,
    )
    const scroller = screen.getByTestId('virtual-log-scroll')
    Object.defineProperty(scroller, 'scrollHeight', {
      configurable: true,
      value: 1000,
    })
    Object.defineProperty(scroller, 'clientHeight', {
      configurable: true,
      value: 200,
    })
    scroller.scrollTop = 100
    fireEvent.scroll(scroller)

    expect(onFollowChange).toHaveBeenCalledWith(false)

    rerender(
      <VirtualLogList
        entries={[entry(1), entry(2)]}
        follow={false}
        showFollowControls
        pausedCount={2}
        onFollowChange={onFollowChange}
        onResumeFollow={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: '2 new lines' })).toBeTruthy()
  })
})
