// What may be sent to a model, and the proof the user chose it.

import { describe, expect, it } from 'vitest'
import { createHashOf } from './content-hash'
import {
  APPROVAL_PROTOCOL_VERSION,
  MAX_CONTEXT_BYTES,
  applyRedactions,
  buildContext,
  contextDestinationMatches,
  contextMatchesSession,
  contextStillApproved,
  utf8Bytes,
  type ApprovedContext,
} from './context-review'

const destination = {
  profileId: 'p-1',
  endpoint: 'https://api.example.test/v1',
  modelId: 'model-a',
}

async function approved(
  text = 'kubectl get pods',
  overrides: Partial<ApprovedContext> = {},
): Promise<ApprovedContext> {
  const built = buildContext({
    kind: 'selection',
    action: 'explain-selection',
    hostId: 'h-1',
    sessionId: 'tab-1',
    text,
  })
  if (!built.ok) throw new Error('fixture context')
  return {
    ...built.context,
    contentSha256: await createHashOf(built.context.text),
    approved: true,
    destination,
    ...overrides,
  }
}

describe('building a context', () => {
  it('leaves sealing to the async digest step', () => {
    const built = buildContext({
      kind: 'selection',
      hostId: 'h-1',
      sessionId: 'tab-1',
      text: 'kubectl get pods',
    })
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.context.text).toBe('kubectl get pods')
    expect(built.context.preview).toBe(built.context.text)
    expect(built.context.contentSha256).toBe('')
    expect(built.context.approvalVersion).toBe(APPROVAL_PROTOCOL_VERSION)
    expect(built.context.destination).toBeNull()
    expect(built.context.bytes).toBe(16)
  })

  it('refuses an empty selection instead of sending nothing', () => {
    expect(
      buildContext({
        kind: 'selection',
        hostId: null,
        sessionId: null,
        text: '',
      }),
    ).toMatchObject({ ok: false, problem: { reason: 'empty' } })
  })

  it('refuses a context over the ceiling, with the byte count', () => {
    const huge = 'x'.repeat(MAX_CONTEXT_BYTES + 1)
    const built = buildContext({
      kind: 'output',
      hostId: null,
      sessionId: null,
      text: huge,
    })
    expect(built).toMatchObject({ ok: false, problem: { reason: 'too-large' } })
    if (built.ok) return
    expect(built.problem.reason === 'too-large' && built.problem.bytes).toBe(
      MAX_CONTEXT_BYTES + 1,
    )
  })

  it('counts bytes, not characters', () => {
    const text = '汉'.repeat(30_000)
    expect(utf8Bytes(text)).toBe(90_000)
    expect(
      buildContext({ kind: 'output', hostId: null, sessionId: null, text }),
    ).toMatchObject({ ok: false, problem: { reason: 'too-large' } })
  })

  it('accepts a context exactly at the ceiling', () => {
    expect(
      buildContext({
        kind: 'output',
        hostId: null,
        sessionId: null,
        text: 'x'.repeat(MAX_CONTEXT_BYTES),
      }).ok,
    ).toBe(true)
  })

  it('is unapproved unless the caller says otherwise', async () => {
    const built = buildContext({
      kind: 'selection',
      hostId: null,
      sessionId: null,
      text: 'ls',
    })
    expect(built.ok && built.context.approved).toBe(false)
    expect(
      await contextStillApproved(built.ok ? built.context : ({} as never)),
    ).toBe(false)
  })
})

describe('redaction edits', () => {
  it('applies non-overlapping edits in order', () => {
    const result = applyRedactions('password=hunter2 token=abc123', [
      { start: 9, end: 16, replacement: '***' },
      { start: 23, end: 29, replacement: '***' },
    ])
    expect(result).toEqual({ ok: true, text: 'password=*** token=***' })
  })

  it('rejects overlapping edits', () => {
    expect(
      applyRedactions('abcdef', [
        { start: 0, end: 3, replacement: 'x' },
        { start: 2, end: 5, replacement: 'y' },
      ]),
    ).toMatchObject({ ok: false })
  })

  it('rejects an out-of-range or inverted edit', () => {
    expect(
      applyRedactions('abc', [{ start: 0, end: 99, replacement: '' }]),
    ).toMatchObject({ ok: false })
    expect(
      applyRedactions('abc', [{ start: 2, end: 1, replacement: '' }]),
    ).toMatchObject({ ok: false })
    expect(
      applyRedactions('abc', [{ start: -1, end: 1, replacement: '' }]),
    ).toMatchObject({ ok: false })
  })

  it('does not mutate the caller array', () => {
    const edits = [
      { start: 4, end: 6, replacement: 'X' },
      { start: 0, end: 2, replacement: 'Y' },
    ]
    const copy = [...edits]
    applyRedactions('abcdefgh', edits)
    expect(edits).toEqual(copy)
  })

  it('the digest covers the redacted text, not the original', async () => {
    const built = buildContext({
      kind: 'output',
      hostId: null,
      sessionId: null,
      text: 'token=secret',
      redactionEdits: [{ start: 6, end: 12, replacement: '***' }],
    })
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.context.text).toBe('token=***')
    expect(built.context.preview).toBe('token=***')
    const sealed = await approved('token=***')
    expect(sealed.contentSha256).toBe(await createHashOf(built.context.text))
  })

  it('can redact down to an empty context, which is then refused', () => {
    expect(
      buildContext({
        kind: 'output',
        hostId: null,
        sessionId: null,
        text: 'secret',
        redactionEdits: [{ start: 0, end: 6, replacement: '' }],
      }),
    ).toMatchObject({ ok: false, problem: { reason: 'empty' } })
  })
})

describe('approval is checked at send time', () => {
  it('uses true SHA-256 over UTF-8 bytes', async () => {
    expect(await createHashOf('kubectl get pods')).toBe(
      '65fc12be8f0f47e291c57db9fabd7f7d8e85bbeb1e25d55806e52ea4596d5339',
    )
    expect(await createHashOf('line1\r\nline2\n中文🙂')).toBe(
      '6af423f06c89c559b203b820a7c57df5dbe0d2588409929089adce0fb06fab3d',
    )
  })

  it('an unchanged approved context passes', async () => {
    expect(await contextStillApproved(await approved('ls -la'))).toBe(true)
  })

  it('a context whose text changed after approval fails', async () => {
    const sealed = await approved('ls -la')
    expect(await contextStillApproved({ ...sealed, text: 'rm -rf /' })).toBe(
      false,
    )
  })

  it('rejects the legacy 32-character digest instead of accepting it', async () => {
    const sealed = await approved('ls -la')
    expect(
      await contextStillApproved({
        ...sealed,
        contentSha256: '050c5d1f7741550f3e200043ca549e3b',
      }),
    ).toBe(false)
  })

  it('rejects an approval from an older protocol version', async () => {
    const sealed = await approved('ls -la')
    expect(
      await contextStillApproved({
        ...sealed,
        approvalVersion: 1 as never,
      }),
    ).toBe(false)
  })
})

describe('destination binding', () => {
  it('matches the profile the user approved', async () => {
    expect(
      contextDestinationMatches(await approved(), {
        id: 'p-1',
        endpoint: 'https://api.example.test/v1',
        modelId: 'model-a',
      }),
    ).toBe(true)
  })

  it('normalizes a trailing slash before comparing', async () => {
    expect(
      contextDestinationMatches(await approved(), {
        id: 'p-1',
        endpoint: 'https://api.example.test/v1/',
        modelId: 'model-a',
      }),
    ).toBe(true)
  })

  it('rejects a changed endpoint, model or profile id', async () => {
    const sealed = await approved()
    expect(
      contextDestinationMatches(sealed, {
        id: 'p-1',
        endpoint: 'https://evil.example.test/v1',
        modelId: 'model-a',
      }),
    ).toBe(false)
    expect(
      contextDestinationMatches(sealed, {
        id: 'p-1',
        endpoint: 'https://api.example.test/v1',
        modelId: 'model-b',
      }),
    ).toBe(false)
    expect(
      contextDestinationMatches(sealed, {
        id: 'p-2',
        endpoint: 'https://api.example.test/v1',
        modelId: 'model-a',
      }),
    ).toBe(false)
  })

  it('rejects an unsealed context', () => {
    const built = buildContext({
      kind: 'selection',
      hostId: null,
      sessionId: null,
      text: 'ls',
    })
    expect(
      contextDestinationMatches(built.ok ? built.context : ({} as never), {
        id: 'p-1',
        endpoint: 'https://api.example.test/v1',
        modelId: 'model-a',
      }),
    ).toBe(false)
  })
})

describe('session binding', () => {
  it('matches the session it was captured on', () => {
    const built = buildContext({
      kind: 'selection',
      hostId: 'h-1',
      sessionId: 'tab-1',
      text: 'ls',
    })
    if (!built.ok) return
    expect(contextMatchesSession(built.context, 'tab-1')).toBe(true)
    expect(contextMatchesSession(built.context, 'tab-2')).toBe(false)
  })

  it('a context with no session is not bound to one', () => {
    const built = buildContext({
      kind: 'output',
      hostId: null,
      sessionId: null,
      text: 'ls',
    })
    if (!built.ok) return
    expect(contextMatchesSession(built.context, null)).toBe(true)
    expect(contextMatchesSession(built.context, 'tab-9')).toBe(true)
  })
})
