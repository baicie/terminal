// DDQ14 — every place the version is written must agree.
//
// ## What the audit found
//
// `release.yml` validates three of them — the root `package.json`, `tauri.conf.json` and
// `Cargo.toml` — and nothing looked at the two workspace packages. Measured before this
// test: the root three said `0.0.1-dev.2` while `packages/frontend/package.json` and
// `packages/team-server/package.json` still said `0.0.1-dev.1`.
//
// ## Why a mismatch matters for an RC build
//
// The installer's file name, the bundle identifier's version field and the updater's
// manifest all derive from different ones of these. A user who reports "0.0.1-dev.1"
// from a package that is actually built into a `-dev.2` installer cannot be helped: the
// number they see is not the number anything else used.
//
// ## Why the test reads the files instead of running release.yml
//
// `release.yml`'s check runs only when a release is cut. This one runs on every PR,
// which is when the drift is introduced — a bump that touches three files and misses
// two is a normal afternoon, not a rare accident.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

const ROOT = path.resolve(import.meta.dirname, '..')

function jsonVersion(relative) {
  const parsed = JSON.parse(readFileSync(path.join(ROOT, relative), 'utf8'))
  return parsed.version
}

function cargoVersion() {
  const text = readFileSync(path.join(ROOT, 'src-tauri/Cargo.toml'), 'utf8')
  // The `[package]` section's own `version`, not a dependency's.
  const section = /^\[package\][\s\S]*?(?=^\[)/m.exec(text)
  assert.ok(section, 'Cargo.toml must have a [package] section')
  const match = /^version\s*=\s*"([^"]+)"/m.exec(section[0])
  assert.ok(match, 'Cargo.toml [package] must declare a version')
  return match[1]
}

const SOURCES = [
  { label: 'package.json', read: () => jsonVersion('package.json') },
  {
    label: 'src-tauri/tauri.conf.json',
    read: () => JSON.parse(readFileSync(path.join(ROOT, 'src-tauri/tauri.conf.json'), 'utf8')).version,
  },
  { label: 'src-tauri/Cargo.toml', read: cargoVersion },
  { label: 'packages/frontend/package.json', read: () => jsonVersion('packages/frontend/package.json') },
  { label: 'packages/team-server/package.json', read: () => jsonVersion('packages/team-server/package.json') },
]

test('every declared version agrees', () => {
  const versions = SOURCES.map(source => ({ label: source.label, version: source.read() }))
  const root = versions[0].version
  const disagreeing = versions.filter(entry => entry.version !== root)
  assert.deepEqual(
    disagreeing,
    [],
    `these files disagree with package.json (${root}): ` +
      disagreeing.map(entry => `${entry.label}=${entry.version}`).join(', '),
  )
})

test('the version is a shape an installer and an updater can compare', () => {
  /*
   * Tauri's bundler and the updater both parse this; a pre-release tag has to be
   * `-something`, not a space or an underscore, or the comparison silently orders two
   * builds the wrong way.
   */
  for (const source of SOURCES) {
    const version = source.read()
    assert.match(
      version,
      /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/,
      `${source.label} has a version the installer cannot compare: ${version}`,
    )
  }
})
