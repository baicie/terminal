import { describe, expect, it, vi } from 'vitest'
import type { Host } from '@/types'
import {
  filterManagedHosts,
  mergeHostTags,
  removeHostTags,
  runHostBulkOperation,
} from './use-host-management'

function host(id: string, overrides: Partial<Host> = {}): Host {
  return {
    id,
    name: 'web',
    hostname: 'web.example.test',
    port: 22,
    username: 'deploy',
    authType: 'password',
    isFavorite: false,
    tags: [],
    portForwards: [],
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  }
}

describe('W2 — bulk tag merging', () => {
  it('merges per host, trims and dedupes', () => {
    expect(mergeHostTags(['prod', ' web '], ['web', 'db', ' '])).toEqual([
      'prod',
      'web',
      'db',
    ])
  })

  it('removes only the named tags', () => {
    expect(removeHostTags(['prod', 'web', 'db'], ['web'])).toEqual([
      'prod',
      'db',
    ])
  })
})

describe('W2 — partial failure and same-name hosts', () => {
  it('keeps same-display-name hosts distinct by id', () => {
    const hosts = [
      host('id-1', { name: 'web' }),
      host('id-2', { name: 'web', hostname: 'other.example.test' }),
    ]
    expect(filterManagedHosts(hosts, 'web', 'all')).toHaveLength(2)
    expect(
      filterManagedHosts(
        [host('a', { groupId: 'g-1' }), host('b')],
        '',
        'ungrouped',
      ).map(item => item.id),
    ).toEqual(['b'])
  })

  it('settles every row and returns the failures instead of aborting', async () => {
    const hosts = [host('id-1'), host('id-2')]
    const operation = vi.fn(async (target: Host) => {
      if (target.id === 'id-2') throw new Error('permission denied')
    })

    const result = await runHostBulkOperation(hosts, operation)

    expect(operation).toHaveBeenCalledTimes(2)
    expect(result.succeeded).toEqual(['id-1'])
    expect(result.failed).toEqual([
      { id: 'id-2', name: 'web', reason: 'permission denied' },
    ])
  })
})
