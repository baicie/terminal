/**
 * Load the real database schema modules under `node --test`.
 *
 * Two Vite-only assumptions do not hold in Node:
 *
 * 1. Vite resolves extensionless relative imports (`./connection-schema-migrations`);
 *    Node's ESM resolver requires the `.ts` extension.
 * 2. Vite replaces `import.meta.env`; Node leaves it undefined.
 *
 * Resolving the extension and supplying the env object keeps the harness driving
 * the shipping migration source instead of a reimplementation. The alternative —
 * changing the product modules to tolerate a non-Vite runtime — would weaken the
 * build-time guarantee that the smoke-migration delay is compiled only into
 * instrumented builds.
 */
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

function isExtensionlessRelative(specifier) {
  return (
    (specifier.startsWith('./') || specifier.startsWith('../')) &&
    !/\.[A-Za-z0-9]+$/.test(specifier)
  )
}

export async function resolve(specifier, context, nextResolve) {
  if (context.parentURL?.endsWith('.ts') && isExtensionlessRelative(specifier)) {
    for (const suffix of ['.ts', '/index.ts']) {
      const candidate = new URL(specifier + suffix, context.parentURL)
      if (existsSync(fileURLToPath(candidate))) {
        return { url: candidate.href, shortCircuit: true }
      }
    }
  }
  return nextResolve(specifier, context)
}

export async function load(url, context, nextLoad) {
  const result = await nextLoad(url, context)
  if (
    !result.source ||
    !(
      url.endsWith('/connection-schema-core.ts') ||
      url.endsWith('/connection-schema-team.ts')
    )
  ) {
    return result
  }
  return {
    ...result,
    source: String(result.source) + '\nimport.meta.env ??= {};\n',
  }
}
