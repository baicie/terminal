import { describe, expect, it } from 'vitest'
import { findImportConflicts } from './export-import-operations'

const localHosts = [
  {
    id: 'h-1',
    name: 'Old',
    hostname: 'old.example',
    port: 22,
    username: 'root',
  },
]

const localKeys = [
  {
    id: 'k-1',
    name: 'Old key',
    key_type: 'ed25519',
    public_key: 'PUB-1',
  },
]

describe('C8 — import preview identity conflicts', () => {
  it('flags the same host id with a different target', () => {
    const conflicts = findImportConflicts(
      {
        hosts: [
          {
            id: 'h-1',
            name: 'New',
            hostname: 'new.example',
            port: 22,
            username: 'root',
          },
        ],
        sshKeys: [],
      },
      localHosts,
      localKeys,
    )
    expect(conflicts).toEqual([
      {
        resource: 'host',
        id: 'h-1',
        name: 'New',
        localTarget: 'root@old.example:22',
        importedTarget: 'root@new.example:22',
      },
    ])
  })

  it('does not flag a rename that keeps the same target', () => {
    expect(
      findImportConflicts(
        {
          hosts: [
            {
              id: 'h-1',
              name: 'Renamed',
              hostname: 'old.example',
              port: 22,
              username: 'root',
            },
          ],
          sshKeys: [],
        },
        localHosts,
        localKeys,
      ),
    ).toEqual([])
  })

  it('flags the same key id with a different public key', () => {
    expect(
      findImportConflicts(
        {
          hosts: [],
          sshKeys: [
            {
              id: 'k-1',
              name: 'New key',
              key_type: 'ed25519',
              public_key: 'PUB-2',
            },
          ],
        },
        localHosts,
        localKeys,
      ),
    ).toMatchObject([{ resource: 'sshKey', id: 'k-1' }])
  })
})
