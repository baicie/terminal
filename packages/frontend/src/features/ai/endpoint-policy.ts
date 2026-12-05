/**
 * Endpoint rules shared by profile validation and approval binding.
 *
 * Kept separate from `model-profile.ts` so the profile editor and the context
 * approval use exactly one definition without either module growing past the
 * project's source-size limit.
 */

/**
 * Query keys that commonly carry credentials. Matching is case-insensitive.
 * This is the same list as the Rust transport check; the two must agree.
 */
export function hasSecretQuery(url: URL): boolean {
  const secretKeys = new Set([
    'key',
    'api_key',
    'apikey',
    'token',
    'access_token',
    'secret',
    'password',
    'sig',
    'signature',
    'auth',
  ])
  for (const key of url.searchParams.keys()) {
    if (secretKeys.has(key.toLowerCase())) return true
  }
  return false
}

/**
 * The form used to compare an approved endpoint with the profile row.
 *
 * The user may type `https://host/v1/` in one place and the stored form may omit the
 * trailing slash. Those are the same destination, so approval compares this
 * normalized form rather than raw strings. It deliberately does not rewrite case in
 * the path or remove query parameters: those can address a different resource.
 */
export function canonicalEndpoint(endpoint: string): string | null {
  try {
    const url = new URL(endpoint)
    if (url.username !== '' || url.password !== '' || url.hash !== '') {
      return null
    }
    url.hash = ''
    url.pathname = url.pathname.replace(/\/+$/, '') || '/'
    return url.toString()
  } catch {
    return null
  }
}
