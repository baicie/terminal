// RC TASK 02.3 — the manifest must be able to disagree with the build request.
//
// ## What these cases are for
//
// A manifest that echoes the requested configuration is a second copy of the request, and
// the outage this task exists for was precisely a request the artifact did not honour:
// `VITE_TERMINAL_SMOKE_BUILD=1` was set, `smoke-probe` was not compiled in, and every
// platform stalled. Fields read back from the artifact can contradict the request; fields
// copied from it cannot.
//
// So the tests drive **real files**: a binary that contains the command names and one that
// does not, a dist directory with content and one without, and they assert that the manifest
// and `manifestProblems` disagree in the right direction.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'

import {
  MANIFEST_SCHEMA_VERSION,
  buildManifest,
  commandsPresent,
  manifestProblems,
  reuseProblems,
  sha256Tree,
} from './build-manifest.mjs'

const scratch = []
after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
})

function tempDir() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rc-task02-manifest-'))
  scratch.push(dir)
  return dir
}

/** A fake artifact tree: a dist directory and a binary with the given strings. */
function artifact({ dist = true, commands = [] } = {}) {
  const dir = tempDir()
  const distDirectory = path.join(dir, 'dist')
  if (dist) {
    mkdirSync(path.join(distDirectory, 'js'), { recursive: true })
    writeFileSync(path.join(distDirectory, 'js', 'index.js'), 'console.log(1)')
  }
  const binaryFile = path.join(dir, 'terminal')
  // The markers are matched as substrings of the raw bytes, which is how a real
  // `generate_handler!` table appears in a binary.
  writeFileSync(binaryFile, `\0\0${commands.join('')}\0\0`)
  return { dir, distDirectory, binaryFile }
}

const base = overrides => ({
  mode: 'smoke-evidence',
  profile: 'debug',
  target: null,
  cwd: process.cwd(),
  env: process.env,
  requestedFeatures: ['smoke-probe', 'custom-protocol'],
  requestedFrontendEnv: { VITE_TERMINAL_SMOKE_BUILD: '1' },
  builtAt: '2026-11-30T00:00:00.000Z',
  ...overrides,
})

describe('RC TASK 02.3 — the manifest records what the artifact is', () => {
  it('reports the smoke commands a real binary carries', () => {
    const { distDirectory, binaryFile } = artifact({
      commands: ['terminal_smoke_config', 'terminal_smoke_reconnect_policy'],
    })
    const manifest = buildManifest(base({ distDirectory, binaryFile }))

    assert.equal(manifest.observed.hasSmokeProbe, true)
    assert.deepEqual(manifest.observed.smokeCommands, [
      'terminal_smoke_config',
      'terminal_smoke_reconnect_policy',
    ])
    assert.deepEqual(manifestProblems(manifest), [])
  })

  it('records a disagreement instead of copying the request', () => {
    /*
     * The measured outage, reproduced as an assertion: the mode and its features were asked
     * for, the binary has none of them. A manifest built from the request would report
     * `hasSmokeProbe: true` here and the bug would be invisible in the artifact's own
     * description.
     */
    const { distDirectory, binaryFile } = artifact({ commands: [] })
    const manifest = buildManifest(base({ distDirectory, binaryFile }))

    assert.equal(manifest.observed.hasSmokeProbe, false)
    assert.deepEqual(manifest.requested.features, ['custom-protocol', 'smoke-probe'])
    const problems = manifestProblems(manifest)
    assert.equal(problems.length, 1)
    assert.match(problems[0], /registers no smoke commands/)
  })

  it('hashes the dist tree, and that hash changes with content', () => {
    const first = artifact()
    const second = artifact()
    const one = buildManifest(base({ distDirectory: first.distDirectory, binaryFile: first.binaryFile }))
    const two = buildManifest(base({ distDirectory: second.distDirectory, binaryFile: second.binaryFile }))
    // Identical content in two directories must agree: the hash is over names and bytes.
    assert.equal(one.artifacts.distHash, two.artifacts.distHash)

    writeFileSync(path.join(second.distDirectory, 'js', 'index.js'), 'console.log(2)')
    assert.notEqual(sha256Tree(second.distDirectory), one.artifacts.distHash)
  })

  it('refuses a production artifact that carries a test surface', () => {
    /*
     * The other direction, and the one DDQ14 turns on: a release build that happens to
     * contain the probe is not releasable. The check is on the **observation**, so a build
     * whose flags said "production" cannot pass by saying so.
     */
    const { distDirectory, binaryFile } = artifact({ commands: ['terminal_smoke_config'] })
    const manifest = buildManifest(
      base({
        mode: 'production',
        requestedFeatures: ['custom-protocol'],
        requestedFrontendEnv: {},
        distDirectory,
        binaryFile,
      }),
    )
    const problems = manifestProblems(manifest)
    assert.ok(
      problems.some(problem => problem.includes('must not be published')),
      problems.join('; '),
    )
  })

  it('names a missing dist as a problem rather than a null success', () => {
    const dir = tempDir()
    const binaryFile = path.join(dir, 'terminal')
    writeFileSync(binaryFile, 'terminal_smoke_config')
    const manifest = buildManifest(
      base({ distDirectory: path.join(dir, 'absent'), binaryFile }),
    )
    assert.equal(manifest.artifacts.distHash, null)
    assert.ok(manifestProblems(manifest).some(p => p.includes('no dist')))
  })

  it('carries the schema version it was written with', () => {
    const { distDirectory, binaryFile } = artifact({ commands: ['terminal_smoke_config'] })
    const manifest = buildManifest(base({ distDirectory, binaryFile }))
    assert.equal(manifest.schemaVersion, MANIFEST_SCHEMA_VERSION)
  })
})

describe('RC TASK 02.3 — reuse has to be checked, not assumed', () => {
  const goodManifest = () => {
    const { distDirectory, binaryFile } = artifact({ commands: ['terminal_smoke_config'] })
    return buildManifest(base({ distDirectory, binaryFile }))
  }

  it('accepts an artifact of the right mode from a clean tree', () => {
    const manifest = goodManifest()
    manifest.source = { commit: 'abc123', dirty: false, fingerprint: null }
    assert.deepEqual(reuseProblems(manifest, { mode: 'smoke-evidence', commit: 'abc123', fingerprint: null }), [])
  })

  it('refuses an artifact built in another mode', () => {
    const manifest = goodManifest()
    manifest.source = { commit: 'abc123', dirty: false, fingerprint: null }
    const problems = reuseProblems(manifest, { mode: 'gui-e2e', commit: 'abc123', fingerprint: null })
    assert.ok(problems.some(p => p.includes('was built in mode smoke-evidence')))
  })

  it('refuses an artifact from a different commit', () => {
    /*
     * The failure mode is a runner that reads a binary left on disk by an earlier job and
     * reports today's measurements against it. The binary is a real artifact; it is just not
     * this checkout's.
     */
    const manifest = goodManifest()
    manifest.source = { commit: 'abc123', dirty: false, fingerprint: null }
    const problems = reuseProblems(manifest, { mode: 'smoke-evidence', commit: 'def456', fingerprint: null })
    assert.ok(problems.some(p => p.includes('this checkout is def456')))
  })

  it('refuses an artifact built from a dirty tree', () => {
    // A dirty build corresponds to no commit, so no evidence can be attributed to one.
    const manifest = goodManifest()
    manifest.source = { commit: 'abc123', dirty: true, fingerprint: null }
    const problems = reuseProblems(manifest, { mode: 'smoke-evidence', commit: 'abc123', fingerprint: null })
    assert.ok(problems.some(p => p.includes('dirty tree')))
  })

  it('reports the probe problem through the reuse path too', () => {
    // A caller that only reads `reuseProblems` must still learn that the artifact cannot run
    // the cases it is about to be measured on.
    const { distDirectory, binaryFile } = artifact({ commands: [] })
    const manifest = buildManifest(base({ distDirectory, binaryFile }))
    manifest.source = { commit: 'abc123', dirty: false, fingerprint: null }
    const problems = reuseProblems(manifest, { mode: 'smoke-evidence', commit: 'abc123', fingerprint: null })
    assert.ok(problems.some(p => p.includes('registers no smoke commands')))
  })
})

describe('RC TASK 02.3 — the observation is a substring match on real bytes', () => {
  it('finds a marker only when it is present', () => {
    const { binaryFile } = artifact({ commands: ['shell_probe_config'] })
    assert.deepEqual(commandsPresent(binaryFile, ['shell_probe_config']), ['shell_probe_config'])
    assert.deepEqual(commandsPresent(binaryFile, ['input_probe_config']), [])
  })
})
