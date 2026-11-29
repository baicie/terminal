#!/usr/bin/env node
// DDQ14 — a shipping build must not carry the developer's absolute paths.
//
// ## Why this exists
//
// The audit found no gate for it: nothing scanned `dist/` or a built binary for
// `/Users/<name>`, `/home/<name>` or `C:\Users\<name>`. Those strings reach a bundle in
// several ordinary ways — a `console.log` of a resolved path, an error message that
// quotes a temp directory, a source map comment — and once shipped they disclose the
// account name of whoever built the artifact.
//
// ## What it checks, and what it deliberately does not
//
// It scans the **frontend bundle** (`dist/`, the directory `vite.config.ts` writes to)
// and, when given a binary, the binary's bytes. It does not scan `docs/verification/`:
// those are historical evidence files, and rewriting them to remove a path would change
// what was measured. They are reported separately by the release checklist.
//
// ## Why the allow-list is narrow
//
// A blanket ban on `/Users/` would fail on vendored code that mentions the prefix in a
// comment or a regex. The pattern requires a **name segment** followed by a path
// separator, which is what an actual leak looks like, and the known-safe forms are
// listed explicitly so a future exception has to be written down.
//
//   node scripts/check-no-absolute-paths.mjs [--dist <dir>] [--binary <file>]
//
// Exit codes:
//   0  nothing found
//   1  at least one match
//   2  a target could not be read

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const ROOT = path.resolve(import.meta.dirname, '..')

/** An absolute home directory with a real account name in it. */
const PATTERNS = [
  // macOS. `[^/\s"'`]+` is the account segment; a bare `/Users/` is not a leak.
  /\/Users\/[A-Za-z0-9._-]+\//g,
  // Linux. `root` is excluded: it is not an account name a bundle should be hiding.
  /\/home\/(?!runner\/)[A-Za-z0-9._-]+\//g,
  // Windows, both separators.
  /[A-Za-z]:\\\\?Users\\\\?[A-Za-z0-9._-]+\\\\/g,
]

/**
 * Strings that match a pattern and are known not to identify a person.
 *
 * Kept explicit so that adding one is a visible decision rather than a regex tweak. The
 * CI runners' own names are here because an artifact built on a runner legitimately
 * mentions `/home/runner/` in, for example, a stack trace of a build-time error — and
 * `runner` is not a person.
 */
const ALLOWED = [
  '/Users/runner/',
  '/home/runner/',
  '/Users/Shared/',
  'C:\\Users\\runner\\',
  'C:\\Users\\Public\\',
]

function isAllowed(match) {
  return ALLOWED.some(prefix => match.startsWith(prefix))
}

function scanText(text, label, problems) {
  for (const pattern of PATTERNS) {
    // `matchAll` needs a fresh lastIndex per call; the regexes are module-level `g`.
    pattern.lastIndex = 0
    for (const match of text.matchAll(pattern)) {
      const value = match[0]
      if (isAllowed(value)) continue
      const index = match.index ?? 0
      const line = text.slice(Math.max(0, index - 40), index + value.length + 40)
      problems.push({
        target: label,
        match: value,
        context: line.replace(/\s+/g, ' ').trim(),
      })
    }
  }
}

/** Every regular file under `dir`, recursively. */
function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) yield* walk(full)
    else if (entry.isFile()) yield full
  }
}

function main() {
  const args = process.argv.slice(2)
  const value = flag => {
    const index = args.indexOf(flag)
    return index >= 0 ? args[index + 1] : null
  }
  const dist = value('--dist') ?? path.join(ROOT, 'dist')
  const binary = value('--binary')

  const problems = []
  let scanned = 0

  if (existsSync(dist)) {
    for (const file of walk(dist)) {
      /*
       * Text formats only. A `.png` or a `.woff2` read as UTF-8 produces replacement
       * characters and could match a pattern by accident; scanning them would make the
       * gate fire on binary noise rather than on a leak.
       */
      if (!/\.(js|mjs|css|html|json|map|txt|svg)$/.test(file)) continue
      const text = readFileSync(file, 'utf8')
      scanText(text, path.relative(ROOT, file), problems)
      scanned += 1
    }
  } else {
    console.error(`check-no-absolute-paths: ${dist} does not exist`)
    console.error('  The frontend must be built before this gate can clear it — a gate')
    console.error('  that scans nothing has not cleared anything.')
    process.exit(2)
  }

  if (binary !== null) {
    if (!existsSync(binary)) {
      console.error(`check-no-absolute-paths: ${binary} does not exist`)
      process.exit(2)
    }
    const bytes = readFileSync(binary)
    // Binary is scanned as latin1 so every byte maps to one character and offsets stay
    // meaningful; a UTF-8 decode would mis-align around multi-byte sequences.
    scanText(bytes.toString('latin1'), path.relative(ROOT, binary), problems)
    scanned += 1
  }

  if (problems.length === 0) {
    console.log(`check-no-absolute-paths: ${scanned} file(s) clean`)
    return
  }

  console.error(`check-no-absolute-paths: ${problems.length} absolute path(s) found`)
  for (const problem of problems.slice(0, 20)) {
    console.error(`  ${problem.target}: ${problem.match}`)
    console.error(`    …${problem.context}…`)
  }
  if (problems.length > 20) console.error(`  …and ${problems.length - 20} more`)
  process.exit(1)
}

void statSync
main()
