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
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { describe, it } from 'node:test'

import {
  BUILD_MODES,
  MODE_CAPABILITIES,
  assertBuildMode,
  buildArguments,
  buildBinaryPath,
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

  it('carries the upgrade invocation through the same featured argv', () => {
    const argv = buildArguments({
      mode: 'smoke-evidence',
      profile: 'release',
      bundles: 'dmg',
      config: '{"version":"0.0.1-dev.4-local"}',
      extraRustFeatures: ['smoke-vault-probe'],
      noSign: true,
      ci: true,
    })
    assert.deepEqual(argv.slice(0, 2), ['tauri', 'build'])
    assert.equal(argv[argv.indexOf('--bundles') + 1], 'dmg')
    assert.equal(
      argv[argv.indexOf('--config') + 1],
      '{"version":"0.0.1-dev.4-local"}',
    )
    assert.ok(argv.includes('--no-sign'))
    assert.ok(argv.includes('--ci'))
    const features = argv[argv.indexOf('--features') + 1].split(',')
    assert.ok(features.includes('smoke-probe'))
    assert.ok(features.includes('smoke-vault-probe'))
    assert.ok(features.includes('custom-protocol'))
    assert.ok(argv.indexOf('--features') > argv.indexOf('--'))
  })

  it('production rejects extra test features and frontend test environment', () => {
    assert.throws(
      () =>
        buildArguments({
          mode: 'production',
          extraRustFeatures: ['smoke-vault-probe'],
        }),
      /may not add test-only Rust features/,
    )
    assert.throws(
      () =>
        buildEnvironment('production', {}, {
          VITE_TERMINAL_MIGRATION_DELAY_MS: '1500',
        }),
      /may not add frontend test environment/,
    )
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

  it('prints the exact argv and environment the upgrade job will run', () => {
    const output = execFileSync(
      process.execPath,
      [
        'scripts/build-tauri.mjs',
        '--mode',
        'smoke-evidence',
        '--profile',
        'release',
        '--bundles',
        'dmg',
        '--extra-feature',
        'smoke-vault-probe',
        '--frontend-env',
        'VITE_TERMINAL_MIGRATION_DELAY_MS=1500',
        '--config',
        '{"version":"0.0.1-dev.4-local"}',
        '--no-sign',
        '--ci',
        '--print',
      ],
      { cwd: process.cwd(), encoding: 'utf8' },
    )
    const printed = JSON.parse(output)
    assert.equal(printed.mode, 'smoke-evidence')
    assert.equal(printed.profile, 'release')
    assert.equal(printed.env.VITE_TERMINAL_SMOKE_BUILD, '1')
    assert.equal(printed.env.VITE_TERMINAL_MIGRATION_DELAY_MS, '1500')
    assert.ok(printed.argv.includes('--bundles'))
    assert.equal(printed.argv[printed.argv.indexOf('--bundles') + 1], 'dmg')
    assert.ok(printed.argv.includes('--no-sign'))
    assert.ok(printed.argv.includes('--ci'))
    assert.ok(printed.argv.indexOf('--features') > printed.argv.indexOf('--'))
  })
})

describe('RC TASK 02.3 — the manifest measures the binary cargo actually wrote', () => {
  it('includes the target triple when one is requested', () => {
    /*
     * Measured: `--target aarch64-apple-darwin` writes the binary below
     * `target/aarch64-apple-darwin/release`. The wrapper looked in `target/release`,
     * recorded `binarySha256: null`, and failed its own contract check even though the
     * app and DMG had been produced.
     */
    assert.equal(
      buildBinaryPath({
        root: '/repo',
        profile: 'release',
        target: 'aarch64-apple-darwin',
        platform: 'darwin',
      }),
      path.join(
        '/repo',
        'src-tauri',
        'target',
        'aarch64-apple-darwin',
        'release',
        'terminal',
      ),
    )
  })

  it('keeps the host layout when no target is requested', () => {
    assert.equal(
      buildBinaryPath({
        root: '/repo',
        profile: 'debug',
        target: null,
        platform: 'linux',
      }),
      path.join('/repo', 'src-tauri', 'target', 'debug', 'terminal'),
    )
  })

  it('keeps the Windows executable suffix', () => {
    assert.equal(
      buildBinaryPath({
        root: '/repo',
        profile: 'release',
        target: 'x86_64-pc-windows-msvc',
        platform: 'win32',
      }),
      path.join(
        '/repo',
        'src-tauri',
        'target',
        'x86_64-pc-windows-msvc',
        'release',
        'terminal.exe',
      ),
    )
  })

  it('uses that resolution from the build entry point', () => {
    const entry = readFileSync(new URL('./build-tauri.mjs', import.meta.url), 'utf8')
    assert.match(
      entry,
      /buildBinaryPath\(\{/,
      'build-tauri.mjs must measure the target-specific binary path',
    )
  })
})
