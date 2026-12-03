import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  BLOCKERS,
  buildWindowsEnvironmentPreflight,
} from './windows-environment-preflight.mjs'

const isolated = {
  isolated: true,
  classification: 'ISOLATED_DEDICATED_USER',
  reasonCode: 'ISOLATED_DEDICATED_USER',
  currentSid: 'S-1-5-21-1001',
  userProfile: 'C:\\Users\\terminal-qa',
  testRoot: 'C:\\Users\\terminal-qa',
  targetInstall: 'C:\\Users\\terminal-qa\\AppData\\Local\\Termius',
  targetVault: 'C:\\Users\\terminal-qa\\AppData\\Roaming\\terminal',
}

const ready = {
  runnerIdentity: 'TERMINAL-QA\\terminal-qa',
  runnerSid: 'S-1-5-21-1000',
  testUserSid: 'S-1-5-21-1001',
  isolationMode: 'dedicated-user',
  profileRoot: 'C:\\Users\\terminal-qa',
  profileCanonicalPath: 'C:\\Users\\terminal-qa',
  installationRoot: 'C:\\Users\\terminal-qa\\AppData\\Local\\Termius',
  vaultLocation: 'C:\\Users\\terminal-qa\\AppData\\Roaming\\terminal',
  installerScope: 'per-user',
  registryScope: 'current-user',
  desktopAvailable: true,
  webview2Available: true,
  disposableEnvironment: true,
}

function build(overrides = {}, isolationOverrides = {}) {
  return buildWindowsEnvironmentPreflight({
    sourceCommit: 'a'.repeat(40),
    isolation: { ...isolated, ...isolationOverrides },
    environment: { ...ready, ...overrides },
  })
}

describe('Windows release qualification preflight', () => {
  it('is safe only when every environment fact is true', () => {
    const report = build()
    assert.equal(report.safeToInstall, true)
    assert.deepEqual(report.blockers, [])
    assert.equal(report.canonicalProfileVerified, true)
  })

  it('preserves the isolation refusal instead of replacing it with a generic blocker', () => {
    const report = build({}, { isolated: false, reasonCode: 'REFUSED_SHARED_RUNNER_PROFILE' })
    assert.equal(report.safeToInstall, false)
    assert.ok(report.blockers.includes('REFUSED_SHARED_RUNNER_PROFILE'))
  })

  it('refuses Session 0 or a missing desktop', () => {
    const report = build({ desktopAvailable: false })
    assert.equal(report.safeToInstall, false)
    assert.ok(report.blockers.includes(BLOCKERS.DESKTOP))
  })

  it('refuses a missing WebView2 runtime', () => {
    const report = build({ webview2Available: false })
    assert.ok(report.blockers.includes(BLOCKERS.WEBVIEW2))
  })

  it('refuses a redirected or non-canonical profile', () => {
    const report = build({ profileCanonicalPath: 'D:\\redirected-profile' })
    assert.ok(report.blockers.includes(BLOCKERS.PROFILE))
  })

  it('refuses machine-wide scopes and a shared identity', () => {
    const report = build({
      installerScope: 'per-machine',
      registryScope: 'machine',
      disposableEnvironment: false,
      testUserSid: 'S-1-5-21-1000',
    })
    assert.ok(report.blockers.includes(BLOCKERS.INSTALLER_SCOPE))
    assert.ok(report.blockers.includes(BLOCKERS.REGISTRY_SCOPE))
    assert.ok(report.blockers.includes(BLOCKERS.DISPOSABLE))
  })

  it('fails closed when evidence is missing', () => {
    const report = buildWindowsEnvironmentPreflight({
      isolation: {},
      environment: {},
    })
    assert.equal(report.safeToInstall, false)
    assert.ok(report.blockers.includes(BLOCKERS.EVIDENCE))
    assert.ok(report.evidenceProblems.length > 0)
  })
})
