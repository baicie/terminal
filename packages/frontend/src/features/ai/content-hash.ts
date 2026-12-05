/**
 * SHA-256 of the UTF-8 bytes of the approved text.
 *
 * This is the digest the Rust side recomputes over the exact string it is about to
 * send. It is deliberately asynchronous: Web Crypto is the browser primitive, and
 * hashing a 64 KiB draft on the main thread with a hand-written implementation would
 * be both slower and easier to get wrong.
 *
 * No trimming, newline translation or Unicode normalization happens here. The bytes
 * hashed are the bytes sent.
 */

export const SHA256_HEX_LENGTH = 64

export async function createHashOf(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) {
    throw new Error(
      'Web Crypto is unavailable, so the approval digest cannot be computed',
    )
  }
  const bytes = new TextEncoder().encode(text)
  const digest = await subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}
