// C2 — one fixture, every consumer, four distinct states.
//
// The shared JSON is also read by the Rust parser test. A vector that changes here
// changes the cross-language contract, so an "accepted in TS, damaged in Rust" row
// cannot ship silently.

import { describe, expect, it } from 'vitest'
import vectors from './credential-ref-vectors.json'
import {
  parseCredentialRef,
  type CredentialResourceType,
} from './credential-ref'
import { hostRowToHost } from '@/store/host-mappers'
import { readKeyCredentialRefState } from './database/key-credential-ref-state'
import { modelProfileSecretState } from './database/ai-profiles'
import { diagnoseImport } from './import-security'
import { currentPlatformProviderId } from './credential-provider-ids'

interface Vector {
  name: string
  raw: string | null
  resource: CredentialResourceType
  state:
    | 'absent'
    | 'valid'
    | 'unknown-provider'
    | 'provider-unavailable'
    | 'unsupported-format'
    | 'unsupported-version'
    | 'malformed'
    | 'empty-kinds'
    | 'kind-not-allowed'
  kinds?: string[]
  version?: number
}

const fixtures = vectors as Vector[]

describe('C2 — shared credential-ref vectors', () => {
  for (const vector of fixtures) {
    it(vector.name, () => {
      const parsed = parseCredentialRef(vector.raw, vector.resource)
      if (vector.state === 'absent') {
        expect(parsed).toEqual({ ok: true, ref: null, problem: null })
        return
      }
      if (vector.state === 'valid') {
        expect(parsed.ok, JSON.stringify(parsed)).toBe(true)
        if (!parsed.ok) return
        expect(parsed.ref?.kinds).toEqual(vector.kinds)
        expect(parsed.ref?.provider).toBe('vault')
        expect(parsed.ref?.version).toBe(vector.version)
        return
      }
      expect(parsed.ok).toBe(false)
      if (parsed.ok) return
      expect(parsed.problem.kind).toBe(vector.state)
    })
  }
})

describe('C2 — the fixture survives the real consumers', () => {
  const systemRef = fixtures.find(
    vector => vector.state === 'provider-unavailable',
  )!.raw
  const modelRef = fixtures.find(
    vector => vector.name === 'model key uses password kind',
  )!.raw

  it('Host mapper keeps a damaged reference distinct from absence', () => {
    const host = hostRowToHost({
      id: 'h-1',
      name: 'prod',
      hostname: 'p.example',
      port: 22,
      username: 'root',
      auth_type: 'password',
      password: null,
      private_key: null,
      credential_ref: systemRef,
      certificate: null,
      group_id: null,
      is_favorite: 0,
      color: null,
      tags: null,
      port_forwards: '[]',
      startup_command: null,
      environment: null,
      jump_host_id: null,
      jump_host_auth_type: null,
      created_at: 0,
      updated_at: 0,
    })
    expect(host.credentialRef).toBeNull()
    expect(host.credentialRefProblem).toMatchObject({
      kind: 'provider-unavailable',
      provider: 'system-keychain',
    })

    const absent = hostRowToHost({
      id: 'h-2',
      name: 'fresh',
      hostname: 'f.example',
      port: 22,
      username: 'root',
      auth_type: 'agent',
      password: null,
      private_key: null,
      credential_ref: null,
      certificate: null,
      group_id: null,
      is_favorite: 0,
      color: null,
      tags: null,
      port_forwards: '[]',
      startup_command: null,
      environment: null,
      jump_host_id: null,
      jump_host_auth_type: null,
      created_at: 0,
      updated_at: 0,
    })
    expect(absent.credentialRefProblem).toBeNull()
  })

  it('SSH key state accepts the legacy shape and reports a wrong resource kind', () => {
    expect(
      readKeyCredentialRefState('{"kinds":["privateKey"],"provider":"vault"}'),
    ).toMatchObject({
      state: 'VALID',
      problem: null,
    })
    expect(
      readKeyCredentialRefState('{"kinds":["password"],"provider":"vault"}'),
    ).toMatchObject({
      state: 'CORRUPT_OR_UNSUPPORTED',
      problem: { kind: 'kind-not-allowed' },
    })
  })

  it('Model profile state uses the same password-kind contract', () => {
    const valid = modelProfileSecretState(modelRef)
    expect(valid.ok).toBe(true)
    if (valid.ok) expect(valid.ref?.kinds).toEqual(['password'])

    const wrong = modelProfileSecretState(
      '{"kinds":["privateKey"],"provider":"vault"}',
    )
    expect(wrong.ok).toBe(false)
    if (!wrong.ok) expect(wrong.problem.kind).toBe('kind-not-allowed')
  })

  it('a system model key is usable on the platform that owns that provider', () => {
    const provider = currentPlatformProviderId()
    if (provider === null) return
    const raw = JSON.stringify({
      formatVersion: 2,
      provider,
      profileId: 'b3a1a4c2-2f83-4f6e-9d5c-1e6c2a7b9f10',
      version: 3,
      kinds: ['password'],
    })
    const state = modelProfileSecretState(raw)
    expect(state.ok).toBe(true)
    if (!state.ok) return
    expect(state.ref?.provider).toBe(provider)
    expect(state.ref?.version).toBe(3)
  })

  it('Import diagnosis still declares a credential for an unavailable provider', () => {
    const diagnosis = diagnoseImport({
      hosts: [
        {
          id: 'h-1',
          name: 'prod',
          credential_ref: systemRef,
        },
      ],
    })
    expect(diagnosis.sourceCredentialRefs).toHaveLength(1)
    expect(diagnosis.sourceCredentialRefs[0]?.id).toBe('h-1')
  })
})
