// The frontend half of the approval-digest contract.
//
// These exact vectors also exist in `src-tauri/src/ai/digest.rs`. They were produced
// independently with Node's `crypto.createHash('sha256')`, so a drift on either side
// fails here or there rather than silently turning every send into `context-changed`.

import { describe, expect, it } from 'vitest'
import { SHA256_HEX_LENGTH, createHashOf } from './content-hash'

describe('content-hash', () => {
  it('is SHA-256 over the UTF-8 bytes, independently pinned', async () => {
    const vectors: Array<[string, string]> = [
      ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
      [
        'kubectl get pods',
        '65fc12be8f0f47e291c57db9fabd7f7d8e85bbeb1e25d55806e52ea4596d5339',
      ],
      [
        'héllo 世界 🙂',
        'c13a1267382c69367ff1883513a27f534327f948dbd33050c6bcc365c498fcb1',
      ],
      [
        'a'.repeat(1000),
        '41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3',
      ],
      [
        'line1\r\nline2\n中文🙂',
        '6af423f06c89c559b203b820a7c57df5dbe0d2588409929089adce0fb06fab3d',
      ],
    ]
    for (const [text, digest] of vectors) {
      expect(await createHashOf(text), JSON.stringify(text)).toBe(digest)
      expect(digest).toHaveLength(SHA256_HEX_LENGTH)
    }
  })

  it('does not trim, translate newlines or normalize Unicode', async () => {
    expect(await createHashOf('x\r\n')).not.toBe(await createHashOf('x\n'))
    expect(await createHashOf(' x ')).not.toBe(await createHashOf('x'))
    expect(await createHashOf('é')).not.toBe(await createHashOf('e\u0301'))
  })
})
