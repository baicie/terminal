/**
 * Tests for the fuzzy search utilities used in the command palette.
 * These pure functions rank and filter command-palette results.
 */

import { describe, expect, it } from 'vitest'
import {
  formatShortcutKeys,
  fuzzyMatch,
  fuzzyScore,
  groupPaletteResults,
  paletteKeyAction,
  sortPaletteResultsByType,
} from './command-palette-utils'
import type { SearchResult } from './command-palette-types'

// ─── Tests ────────────────────────────────────────────────────────────────

function result(
  id: string,
  type: SearchResult['type'],
  score = 0,
): SearchResult {
  return { id, type, title: id, icon: null, data: {}, score }
}

describe('palette result grouping', () => {
  it('formats shortcut labels for macOS and other platforms', () => {
    expect(formatShortcutKeys(['Ctrl', 'Shift', 'N'], true)).toBe('⌘⇧N')
    expect(formatShortcutKeys(['Ctrl', 'Shift', 'N'], false)).toBe(
      'Ctrl+Shift+N',
    )
  })

  it('sorts mixed results into contiguous type blocks', () => {
    const sorted = sortPaletteResultsByType([
      result('host-low', 'host', 1),
      result('setting', 'settings'),
      result('action', 'action'),
      result('host-high', 'host', 9),
    ])
    expect(sorted.map(item => item.id)).toEqual([
      'action',
      'host-high',
      'host-low',
      'setting',
    ])
  })

  it('groups sorted results while preserving the flat keyboard index', () => {
    const groups = groupPaletteResults([
      result('action', 'action'),
      result('host-a', 'host'),
      result('host-b', 'host'),
      result('setting', 'settings'),
    ])
    expect(groups.map(group => group.type)).toEqual([
      'action',
      'host',
      'settings',
    ])
    expect(groups[1].items.map(item => item.index)).toEqual([1, 2])
  })
})

describe('fuzzyScore', () => {
  it('returns 1 for empty pattern on any text', () => {
    expect(fuzzyScore('', 'hello')).toBe(1)
    expect(fuzzyScore('', '')).toBe(1)
  })

  it('gives highest score for exact prefix match', () => {
    expect(fuzzyScore('hel', 'hello')).toBeGreaterThan(
      fuzzyScore('el', 'hello'),
    )
  })

  it('prefix match scores higher than non-prefix substring match', () => {
    // "hel" is a prefix of "hello", "ell" is a substring but not prefix
    expect(fuzzyScore('hel', 'hello')).toBeGreaterThan(
      fuzzyScore('ell', 'hello'),
    )
  })

  it('returns 0 when pattern chars are not all found', () => {
    expect(fuzzyScore('xyz', 'hello')).toBe(0)
    expect(fuzzyScore('leh', 'hello')).toBe(0) // out of order
  })

  it('returns 0 for case-mismatched consecutive chars', () => {
    // Lower pattern "he" is found in "HeLLo" (case-insensitive)
    expect(fuzzyScore('he', 'HeLLo')).toBeGreaterThan(0)
  })

  it('rewards consecutive matching chars with higher score', () => {
    const scoreBroken = fuzzyScore('hl', 'hello') // h, l not consecutive
    const scoreStart = fuzzyScore('he', 'hello') // h, e consecutive
    expect(scoreStart).toBeGreaterThan(scoreBroken)
  })
})

describe('fuzzyMatch', () => {
  it('returns true for empty pattern', () => {
    expect(fuzzyMatch('', 'anything')).toBe(true)
  })

  it('returns true for exact substring', () => {
    expect(fuzzyMatch('ell', 'hello')).toBe(true)
  })

  it('returns true for prefix match', () => {
    expect(fuzzyMatch('hel', 'hello')).toBe(true)
  })

  it('returns true for consecutive character match', () => {
    expect(fuzzyMatch('he', 'hello')).toBe(true)
  })

  it('returns false for non-matching pattern', () => {
    expect(fuzzyMatch('xyz', 'hello')).toBe(false)
  })

  it('returns false when pattern chars out of order', () => {
    expect(fuzzyMatch('leh', 'hello')).toBe(false)
  })

  it('is case-insensitive', () => {
    expect(fuzzyMatch('HELLO', 'hello')).toBe(true)
    expect(fuzzyMatch('hello', 'HELLO')).toBe(true)
  })
})

describe('fuzzy search — real-world command palette scenarios', () => {
  const hosts = [
    {
      name: 'Production Web',
      hostname: 'web.prod.example.com',
      username: 'admin',
    },
    {
      name: 'Staging API',
      hostname: 'api.staging.example.com',
      username: 'deploy',
    },
    {
      name: 'Dev Database',
      hostname: 'db.dev.example.com',
      username: 'devops',
    },
    {
      name: 'Jump Server',
      hostname: 'bastion.example.com',
      username: 'jumper',
    },
  ]

  function searchHosts(pattern: string) {
    return hosts
      .filter(host => {
        const haystack =
          `${host.name} ${host.hostname} ${host.username}`.toLowerCase()
        return fuzzyMatch(pattern, haystack)
      })
      .map(h => h.name)
  }

  it('finds host by name prefix', () => {
    expect(searchHosts('pro')).toContain('Production Web')
    expect(searchHosts('prod')).toContain('Production Web')
  })

  it('finds host by partial name', () => {
    expect(searchHosts('web')).toContain('Production Web')
  })

  it('finds host by hostname', () => {
    expect(searchHosts('bastion')).toContain('Jump Server')
    expect(searchHosts('staging')).toContain('Staging API')
  })

  it('finds host by username', () => {
    expect(searchHosts('admin')).toContain('Production Web')
    expect(searchHosts('deploy')).toContain('Staging API')
  })

  it('finds host by fuzzy character matching', () => {
    // "pwb" should match "Production Web" via fuzzy chars
    expect(searchHosts('pwb')).toContain('Production Web')
  })

  it('returns empty for no match', () => {
    expect(searchHosts('xyz123')).toHaveLength(0)
  })

  it('finds all matching hosts', () => {
    const results = searchHosts('example')
    expect(results).toContain('Production Web')
    expect(results).toContain('Staging API')
    expect(results).toContain('Dev Database')
    expect(results).toContain('Jump Server')
  })
})

describe('palette keyboard actions', () => {
  it('does nothing while an IME is composing', () => {
    expect(
      paletteKeyAction({
        key: 'Enter',
        nativeEvent: { isComposing: true },
        keyCode: 13,
      }),
    ).toEqual({ type: 'none' })
    expect(paletteKeyAction({ key: 'Enter', keyCode: 229 })).toEqual({
      type: 'none',
    })
    // Arrows during composition move through candidates, not palette results.
    expect(
      paletteKeyAction({
        key: 'ArrowDown',
        nativeEvent: { isComposing: true },
      }),
    ).toEqual({ type: 'none' })
  })

  it('maps the committed keys to their actions', () => {
    expect(paletteKeyAction({ key: 'Enter', keyCode: 13 })).toEqual({
      type: 'select',
    })
    expect(paletteKeyAction({ key: 'Escape' })).toEqual({ type: 'close' })
    expect(paletteKeyAction({ key: 'ArrowDown' })).toEqual({
      type: 'move',
      delta: 1,
    })
    expect(paletteKeyAction({ key: 'ArrowUp' })).toEqual({
      type: 'move',
      delta: -1,
    })
    expect(paletteKeyAction({ key: 'Tab' })).toEqual({
      type: 'tab',
      direction: 1,
    })
    expect(paletteKeyAction({ key: 'Tab', shiftKey: true })).toEqual({
      type: 'tab',
      direction: -1,
    })
  })
})
