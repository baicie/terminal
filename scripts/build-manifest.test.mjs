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
  artifactProblems,
  buildManifest,
  commandsPresent,
  manifestProblems,
  readManifest,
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
    /*
     * This case used to pass `fingerprint: null` on both sides and assert agreement —
     * which it got, because the comparison was a placeholder. A null fingerprint is a
     * refusal now (see the TASK 17.2 cases), so the case carries a real value.
     */
    const manifest = goodManifest()
    const fingerprint = 'c'.repeat(64)
    manifest.source = { commit: 'abc123', dirty: false, fingerprint }
    assert.deepEqual(
      reuseProblems(manifest, { mode: 'smoke-evidence', commit: 'abc123', fingerprint }),
      [],
    )
  })

  it('refuses an artifact built in another mode', () => {
    const manifest = goodManifest()
    manifest.source = { commit: 'abc123', dirty: false, fingerprint: 'c'.repeat(64) }
    const problems = reuseProblems(manifest, { mode: 'gui-e2e', commit: 'abc123', fingerprint: 'c'.repeat(64) })
    assert.ok(problems.some(p => p.includes('was built in mode smoke-evidence')))
  })

  it('refuses an artifact from a different commit', () => {
    /*
     * The failure mode is a runner that reads a binary left on disk by an earlier job and
     * reports today's measurements against it. The binary is a real artifact; it is just not
     * this checkout's.
     */
    const manifest = goodManifest()
    manifest.source = { commit: 'abc123', dirty: false, fingerprint: 'c'.repeat(64) }
    const problems = reuseProblems(manifest, { mode: 'smoke-evidence', commit: 'def456', fingerprint: 'c'.repeat(64) })
    assert.ok(problems.some(p => p.includes('this checkout is def456')))
  })

  it('refuses an artifact built from a dirty tree', () => {
    // A dirty build corresponds to no commit, so no evidence can be attributed to one.
    const manifest = goodManifest()
    manifest.source = { commit: 'abc123', dirty: true, fingerprint: 'c'.repeat(64) }
    const problems = reuseProblems(manifest, { mode: 'smoke-evidence', commit: 'abc123', fingerprint: 'c'.repeat(64) })
    assert.ok(problems.some(p => p.includes('dirty tree')))
  })

  it('reports the probe problem through the reuse path too', () => {
    // A caller that only reads `reuseProblems` must still learn that the artifact cannot run
    // the cases it is about to be measured on.
    const { distDirectory, binaryFile } = artifact({ commands: [] })
    const manifest = buildManifest(base({ distDirectory, binaryFile }))
    manifest.source = { commit: 'abc123', dirty: false, fingerprint: 'c'.repeat(64) }
    const problems = reuseProblems(manifest, { mode: 'smoke-evidence', commit: 'abc123', fingerprint: 'c'.repeat(64) })
    assert.ok(problems.some(p => p.includes('registers no smoke commands')))
  })
})

describe('RC TASK 17.2 — the fingerprint is recorded and compared', () => {
  const FP = 'a'.repeat(64)

  it('records the fingerprint it was given', () => {
    const { distDirectory, binaryFile } = artifact({ commands: ['terminal_smoke_config'] })
    const manifest = buildManifest(base({ distDirectory, binaryFile, fingerprint: FP }))
    assert.equal(manifest.source.fingerprint, FP)
  })

  it('leaves the fingerprint null when none was supplied', () => {
    // Honest: a manifest that invented a fingerprint would be attributing the artifact
    // to a source tree nobody measured.
    const { distDirectory, binaryFile } = artifact({ commands: ['terminal_smoke_config'] })
    const manifest = buildManifest(base({ distDirectory, binaryFile }))
    assert.equal(manifest.source.fingerprint, null)
  })

  it('accepts an artifact built from the same sources', () => {
    const { distDirectory, binaryFile } = artifact({ commands: ['terminal_smoke_config'] })
    const manifest = buildManifest(base({ distDirectory, binaryFile, fingerprint: FP }))
    manifest.source = { commit: 'abc123', dirty: false, fingerprint: FP }
    assert.deepEqual(
      reuseProblems(manifest, { mode: 'smoke-evidence', commit: 'abc123', fingerprint: FP }),
      [],
    )
  })

  it('refuses an artifact built from different sources', () => {
    /*
     * The gap this replaces: `reuseProblems` used to push a note saying comparison was
     * "implemented elsewhere" and return with no problem, so a caller that passed a
     * mismatched fingerprint was told the artifact was fine.
     */
    const { distDirectory, binaryFile } = artifact({ commands: ['terminal_smoke_config'] })
    const manifest = buildManifest(base({ distDirectory, binaryFile, fingerprint: FP }))
    manifest.source = { commit: 'abc123', dirty: false, fingerprint: FP }
    const problems = reuseProblems(manifest, {
      mode: 'smoke-evidence',
      commit: 'abc123',
      fingerprint: 'b'.repeat(64),
    })
    assert.ok(
      problems.some(p => p.includes('built from sources')),
      `a mismatched fingerprint must be refused, got ${JSON.stringify(problems)}`,
    )
  })

  it('refuses an artifact that records no fingerprint', () => {
    const { distDirectory, binaryFile } = artifact({ commands: ['terminal_smoke_config'] })
    const manifest = buildManifest(base({ distDirectory, binaryFile }))
    manifest.source = { commit: 'abc123', dirty: false, fingerprint: null }
    const problems = reuseProblems(manifest, { mode: 'smoke-evidence', commit: 'abc123', fingerprint: FP })
    assert.ok(problems.some(p => p.includes('records no source fingerprint')))
  })

  it('refuses a caller that supplies no fingerprint', () => {
    // Fail-closed in the other direction: a caller that cannot say what sources it is
    // about to measure cannot be told "reuse is fine".
    const { distDirectory, binaryFile } = artifact({ commands: ['terminal_smoke_config'] })
    const manifest = buildManifest(base({ distDirectory, binaryFile, fingerprint: FP }))
    manifest.source = { commit: 'abc123', dirty: false, fingerprint: FP }
    const problems = reuseProblems(manifest, { mode: 'smoke-evidence', commit: 'abc123', fingerprint: null })
    assert.ok(problems.some(p => p.includes('caller supplied no source fingerprint')))
  })
})

describe('RC TASK 02.3 — the observation is a substring match on real bytes', () => {
  it('finds a marker only when it is present', () => {
    const { binaryFile } = artifact({ commands: ['shell_probe_config'] })
    assert.deepEqual(commandsPresent(binaryFile, ['shell_probe_config']), ['shell_probe_config'])
    assert.deepEqual(commandsPresent(binaryFile, ['input_probe_config']), [])
  })
})

describe('RC TASK 17.3 — reuse re-hashes the artifact instead of trusting the manifest', () => {
  it('accepts an untouched artifact', () => {
    const { distDirectory, binaryFile } = artifact({ commands: ['terminal_smoke_config'] })
    const manifest = buildManifest(base({ distDirectory, binaryFile }))
    assert.deepEqual(artifactProblems(manifest, { binaryFile, distDirectory }), [])
  })

  it('refuses a binary replaced after the build', () => {
    /*
     * The case the manifest comparison alone cannot catch: the manifest is intact and
     * consistent, and the binary next to it is a different one. A rebuild in place, a
     * partial copy from another job, or a hand-edited artifact all look like this.
     */
    const { distDirectory, binaryFile } = artifact({ commands: ['terminal_smoke_config'] })
    const manifest = buildManifest(base({ distDirectory, binaryFile }))
    writeFileSync(binaryFile, 'something else entirely')
    const problems = artifactProblems(manifest, { binaryFile, distDirectory })
    assert.ok(
      problems.some(p => p.includes('the binary on disk is')),
      `a replaced binary must be refused, got ${JSON.stringify(problems)}`,
    )
  })

  it('refuses a dist tree changed after the build', () => {
    const { distDirectory, binaryFile } = artifact({ commands: ['terminal_smoke_config'] })
    const manifest = buildManifest(base({ distDirectory, binaryFile }))
    writeFileSync(path.join(distDirectory, 'js', 'index.js'), 'console.log("rebuilt")')
    const problems = artifactProblems(manifest, { binaryFile, distDirectory })
    assert.ok(
      problems.some(p => p.includes('the dist tree is')),
      `a changed dist must be refused, got ${JSON.stringify(problems)}`,
    )
  })

  it('names a missing binary rather than throwing', () => {
    const { distDirectory, binaryFile } = artifact({ commands: ['terminal_smoke_config'] })
    const manifest = buildManifest(base({ distDirectory, binaryFile }))
    const problems = artifactProblems(manifest, {
      binaryFile: path.join(distDirectory, 'absent'),
      distDirectory,
    })
    assert.ok(problems.some(p => p.includes('does not exist')))
  })

  it('ignores a dist directory the caller did not pass', () => {
    // A caller that only reuses the binary must not be failed for a dist it never
    // claimed to have.
    const { distDirectory, binaryFile } = artifact({ commands: ['terminal_smoke_config'] })
    const manifest = buildManifest(base({ distDirectory, binaryFile }))
    writeFileSync(path.join(distDirectory, 'js', 'index.js'), 'changed')
    assert.deepEqual(artifactProblems(manifest, { binaryFile }), [])
  })
})

describe('RC TASK 17.3 — a manifest that cannot be read is a refusal, not a crash', () => {
  it('accepts a manifest it just wrote', () => {
    const { dir, distDirectory, binaryFile } = artifact({ commands: ['terminal_smoke_config'] })
    const manifestPath = path.join(dir, 'build-manifest.json')
    writeFileSync(manifestPath, JSON.stringify(buildManifest(base({ distDirectory, binaryFile }))))
    const { manifest, problem } = readManifest(manifestPath)
    assert.equal(problem, null)
    assert.equal(manifest.observed.hasSmokeProbe, true)
  })

  it('reports a missing manifest', () => {
    const { manifest, problem } = readManifest('/nonexistent/build-manifest.json')
    assert.equal(manifest, null)
    assert.match(problem, /does not exist/)
  })

  it('reports a truncated manifest', () => {
    const dir = tempDir()
    const manifestPath = path.join(dir, 'build-manifest.json')
    writeFileSync(manifestPath, '{"schemaVersion": 1,')
    const { manifest, problem } = readManifest(manifestPath)
    assert.equal(manifest, null)
    assert.match(problem, /not readable JSON/)
  })

  it('reports a manifest that is not an object', () => {
    const dir = tempDir()
    const manifestPath = path.join(dir, 'build-manifest.json')
    writeFileSync(manifestPath, '[1,2,3]')
    assert.match(readManifest(manifestPath).problem, /not a manifest object/)
  })
})

describe('RC TASK 17.8 — each reuse refusal corresponds to a distinct mutation', () => {
  /*
   * The task book asks for these as mutations against the gate. Written as cases rather
   * than procedures: each one takes an artifact that passes and breaks exactly one
   * thing, so a gate that stopped checking that thing would leave its case green while
   * the others stayed red.
   */
  const fingerprint = 'd'.repeat(64)
  const goodArtifact = () => {
    const made = artifact({ commands: ['terminal_smoke_config'] })
    const manifest = buildManifest(
      base({ distDirectory: made.distDirectory, binaryFile: made.binaryFile, fingerprint }),
    )
    manifest.source = { commit: 'abc123', dirty: false, fingerprint }
    const manifestPath = path.join(made.dir, 'build-manifest.json')
    writeFileSync(manifestPath, JSON.stringify(manifest))
    return { ...made, manifestPath, manifest }
  }

  it('a matching artifact passes every check', () => {
    const { binaryFile, distDirectory, manifestPath } = goodArtifact()
    const { manifest, problem } = readManifest(manifestPath)
    assert.equal(problem, null)
    const problems = [
      ...reuseProblems(manifest, { mode: 'smoke-evidence', commit: 'abc123', fingerprint }),
      ...artifactProblems(manifest, { binaryFile, distDirectory }),
    ]
    assert.deepEqual(problems, [])
  })

  it('binary mutated, manifest untouched → caught', () => {
    const { binaryFile, distDirectory, manifestPath } = goodArtifact()
    writeFileSync(binaryFile, 'swapped artifact')
    const { manifest } = readManifest(manifestPath)
    assert.ok(
      artifactProblems(manifest, { binaryFile, distDirectory }).some(p =>
        p.includes('the binary on disk is'),
      ),
    )
  })

  it('dist mutated, manifest untouched → caught', () => {
    const { binaryFile, distDirectory, manifestPath } = goodArtifact()
    writeFileSync(path.join(distDirectory, 'js', 'index.js'), 'regenerated')
    const { manifest } = readManifest(manifestPath)
    assert.ok(
      artifactProblems(manifest, { binaryFile, distDirectory }).some(p =>
        p.includes('the dist tree is'),
      ),
    )
  })

  it('stale fingerprint recorded → caught', () => {
    const { manifestPath } = goodArtifact()
    const { manifest } = readManifest(manifestPath)
    assert.ok(
      reuseProblems(manifest, { mode: 'smoke-evidence', commit: 'abc123', fingerprint: 'e'.repeat(64) })
        .some(p => p.includes('built from sources')),
    )
  })

  it('null fingerprint → caught', () => {
    const { manifestPath } = goodArtifact()
    const { manifest } = readManifest(manifestPath)
    assert.ok(
      reuseProblems(manifest, { mode: 'smoke-evidence', commit: 'abc123', fingerprint: null })
        .some(p => p.includes('caller supplied no source fingerprint')),
    )
  })

  it('dirty source presented as a formal build → caught', () => {
    const { manifestPath } = goodArtifact()
    const { manifest } = readManifest(manifestPath)
    manifest.source = { ...manifest.source, dirty: true }
    assert.ok(
      reuseProblems(manifest, { mode: 'smoke-evidence', commit: 'abc123', fingerprint })
        .some(p => p.includes('dirty tree')),
    )
  })

  it('a binary from another mode → caught', () => {
    const { manifestPath } = goodArtifact()
    const { manifest } = readManifest(manifestPath)
    assert.ok(
      reuseProblems(manifest, { mode: 'gui-e2e', commit: 'abc123', fingerprint })
        .some(p => p.includes('was built in mode')),
    )
  })
})
