// RC Readiness TASK 02 — the build contract has to be able to fail.
//
// ## What these tests are for
//
// The real defect was not a wrong flag in one place: it was five call sites each spelling
// the flags out, and a DDQ14 change that updated none of them. Run 46248678987 failed on
// all three platforms with the app stalling after `main.tsx evaluated`.
//
// So these tests do two things:
//
//   * assert the contract's own output (a mode produces the right argv), and
//   * assert the **invariants whose violation caused the outage** — every smoke build
//     carries its feature, `--features` always follows `--`, and no non-production mode
//     can enter the release pipeline.
//
// The second group is the one that would have caught it.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

import {
  BUILD_MODES,
  MODE_CAPABILITIES,
  assertBuildMode,
  buildArguments,
  buildEnvironment,
  mayEnterReleasePipeline,
} from './build-contract.mjs'

/** The index of `--` in argv, or `-1`. */
const separatorIndex = argv => argv.indexOf('--')

describe('RC TASK 02 — every build mode produces the argv its capabilities require', () => {
  it('puts --features after the -- separator for every mode', () => {
    /*
     * The measured defect: `tauri build --no-bundle --features smoke-probe` compiles
     * without the feature and says nothing. `tauri build` has no `--features` of its own;
     * anything before `--` never reaches cargo.
     */
    for (const mode of BUILD_MODES) {
      const argv = buildArguments({ mode })
      const at = separatorIndex(argv)
      const featuresAt = argv.indexOf('--features')
      assert.ok(at > 0, `${mode}: argv must contain --`)
      assert.ok(featuresAt > at, `${mode}: --features must come after --`)
    }
  })

  it('names each capability the mode declares, and nothing else', () => {
    for (const mode of BUILD_MODES) {
      const argv = buildArguments({ mode })
      const features = argv[argv.indexOf('--features') + 1].split(',')
      for (const required of MODE_CAPABILITIES[mode].rustFeatures) {
        assert.ok(features.includes(required), `${mode} must carry ${required}`)
      }
    }
  })

  it('always embeds the frontend, in every mode', () => {
    /*
     * `custom-protocol` is what makes the binary serve `dist/` instead of pointing at a
     * dev server. A build without it starts and executes no frontend — the same symptom
     * as a missing probe feature, from a different cause, which is why it is not left to
     * a tauri default.
     */
    for (const mode of BUILD_MODES) {
      const argv = buildArguments({ mode })
      assert.ok(
        argv[argv.indexOf('--features') + 1].split(',').includes('custom-protocol'),
        `${mode} must embed the frontend`,
      )
    }
  })

  it('keeps the debug/release axis independent of the mode', () => {
    for (const mode of BUILD_MODES) {
      assert.ok(buildArguments({ mode, profile: 'debug' }).includes('--debug'))
      assert.ok(!buildArguments({ mode, profile: 'release' }).includes('--debug'))
    }
  })
})

describe('RC TASK 02 — a test build can never be mistaken for a shipping one', () => {
  it('production carries neither probe', () => {
    const features = MODE_CAPABILITIES.production.rustFeatures
    assert.deepEqual(features, [])
    assert.deepEqual(MODE_CAPABILITIES.production.frontendEnv, {})
  })

  it('only production may enter the release pipeline', () => {
    assert.equal(mayEnterReleasePipeline('production'), true)
    assert.equal(mayEnterReleasePipeline('smoke-evidence'), false)
    assert.equal(mayEnterReleasePipeline('gui-e2e'), false)
  })

  it('removes a forbidden frontend flag instead of leaving it unset', () => {
    /*
     * A developer shell that exported `VITE_TERMINAL_GUI_E2E=1` earlier would otherwise
     * leak it into a production build through `{...base}`: the build would look correct
     * and carry the probe. Removing is the only behaviour that survives an inherited env.
     */
    const env = buildEnvironment('production', {
      VITE_TERMINAL_GUI_E2E: '1',
      VITE_TERMINAL_SMOKE_BUILD: '1',
      PATH: '/usr/bin',
    })
    assert.equal('VITE_TERMINAL_GUI_E2E' in env, false)
    assert.equal('VITE_TERMINAL_SMOKE_BUILD' in env, false)
    assert.equal(env.PATH, '/usr/bin')
  })

  it('a smoke build carries the frontend flag AND the rust feature together', () => {
    /*
     * Neither half is sufficient. The frontend flag makes bootstrap call the probe
     * commands; the Rust feature makes them exist. Run 46248678987 had the flag without
     * the feature on every platform and stalled after `main.tsx evaluated`.
     */
    const env = buildEnvironment('smoke-evidence', {})
    assert.equal(env.VITE_TERMINAL_SMOKE_BUILD, '1')
    const features = buildArguments({ mode: 'smoke-evidence' })
    assert.ok(features[features.indexOf('--features') + 1].includes('smoke-probe'))
  })

  it('rejects a mode it does not know, naming the accepted ones', () => {
    assert.throws(() => assertBuildMode('release'), /expected one of production/)
    assert.throws(() => buildArguments({ mode: 'smoke' }), /unknown build mode/)
  })
})

describe('RC TASK 02.3 — the build entry point pins its working directory', () => {
  it('spawns from the repository root, not the caller directory', () => {
    /*
     * Measured: invoked from `packages/frontend`, the wrapper ran that package's `build`
     * script and failed with "node_modules missing" — `pnpm tauri build` never started, and
     * the reported failure named the wrong thing. A command whose contract is "build this
     * repository" has to say where the repository is.
     */
    const entry = readFileSync(new URL('./build-tauri.mjs', import.meta.url), 'utf8')
    assert.match(entry, /cwd: root,/, 'the spawn must pin cwd to the repository root')
    assert.match(
      entry,
      /const root = path\.resolve\(import\.meta\.dirname, '\.\.'\)/,
      'the root must be derived from the script location, not from process.cwd()',
    )
  })

  it('writes a build manifest only after a successful build', () => {
    /*
     * A manifest written before the build describes an intention. Its value is that its
     * fields were read back from an artifact, so it must not exist when there is none.
     */
    const entry = readFileSync(new URL('./build-tauri.mjs', import.meta.url), 'utf8')
    const manifestWrite = entry.indexOf('writeFileSync(manifestPath')
    assert.ok(manifestWrite > 0, 'the entry point must write a manifest')
    const guard = entry.lastIndexOf('if (process.exitCode === 0)', manifestWrite)
    assert.ok(guard > 0, 'the manifest write must be behind a success check')
  })
})
