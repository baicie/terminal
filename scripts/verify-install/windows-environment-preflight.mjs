#!/usr/bin/env node
/**
 * Windows release-qualification environment preflight.
 *
 * `windows-isolation-check.ps1` answers one question: is the current profile a
 * disposable/dedicated one rather than the shared runner profile? A real install
 * qualification needs four more facts before an installer may run:
 *
 *   * an interactive desktop (Session 0 is not a GUI);
 *   * a WebView2 runtime;
 *   * a canonical profile path;
 *   * declared installer and registry scopes that match the product.
 *
 * The PowerShell wrapper collects facts; this module decides. Keeping the decision
 * pure means the same rules are tested on every platform, while the Windows job still
 * exercises the collection path.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

export const BLOCKERS = {
  ISOLATION: 'BLOCKED_WINDOWS_PROFILE_ISOLATION',
  DESKTOP: 'BLOCKED_WINDOWS_INTERACTIVE_DESKTOP',
  WEBVIEW2: 'BLOCKED_WINDOWS_WEBVIEW2',
  PROFILE: 'BLOCKED_WINDOWS_PROFILE_CANONICAL',
  INSTALLER_SCOPE: 'BLOCKED_WINDOWS_INSTALLER_SCOPE',
  REGISTRY_SCOPE: 'BLOCKED_WINDOWS_REGISTRY_SCOPE',
  DISPOSABLE: 'BLOCKED_WINDOWS_NOT_DISPOSABLE',
  EVIDENCE: 'BLOCKED_WINDOWS_PREFLIGHT_EVIDENCE',
}

function text(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

/**
 * Turn raw Windows evidence into the report an operator and the upgrade harness read.
 *
 * `safeToInstall` is true only when every fact is true. A missing fact is a blocker,
 * never a default: this report authorises writes to a real Windows profile.
 */
export function buildWindowsEnvironmentPreflight(input) {
  const environment = input?.environment ?? {}
  const isolation = input?.isolation ?? {}
  const problems = []

  const runnerIdentity = text(environment.runnerIdentity)
  const runnerSid = text(environment.runnerSid) ?? text(isolation.currentSid)
  const testUserSid = text(environment.testUserSid) ?? text(isolation.currentSid)
  const isolationMode = text(environment.isolationMode) ?? text(isolation.classification)
  const profileRoot = text(environment.profileRoot) ?? text(isolation.userProfile)
  const profileCanonicalPath =
    text(environment.profileCanonicalPath) ?? text(isolation.testRoot)
  const installationRoot =
    text(environment.installationRoot) ?? text(isolation.targetInstall)
  const vaultLocation = text(environment.vaultLocation) ?? text(isolation.targetVault)

  const required = [
    ['sourceCommit', input?.sourceCommit],
    ['runnerIdentity', runnerIdentity],
    ['runnerSid', runnerSid],
    ['testUserSid', testUserSid],
    ['isolationMode', isolationMode],
    ['profileRoot', profileRoot],
    ['profileCanonicalPath', profileCanonicalPath],
    ['installationRoot', installationRoot],
    ['vaultLocation', vaultLocation],
  ]
  for (const [name, value] of required) {
    if (text(value) === null) problems.push(`missing ${name}`)
  }

  const canonicalProfileVerified =
    environment.canonicalProfileVerified === true ||
    (text(profileRoot) !== null &&
      text(profileCanonicalPath) !== null &&
      path.win32.resolve(profileRoot).toLowerCase() ===
        path.win32.resolve(profileCanonicalPath).toLowerCase())
  const installerScope = text(environment.installerScope)
  const registryScope = text(environment.registryScope)
  const installerScopeVerified = installerScope === 'per-user'
  const registryScopeVerified = registryScope === 'current-user'
  const desktopAvailable = environment.desktopAvailable === true
  const webview2Available = environment.webview2Available === true
  const disposableEnvironment =
    environment.disposableEnvironment === true ||
    (runnerSid !== null && testUserSid !== null && runnerSid !== testUserSid)

  const blockers = []
  if (isolation.isolated !== true) {
    blockers.push(text(isolation.reasonCode) ?? BLOCKERS.ISOLATION)
  }
  if (!desktopAvailable) blockers.push(BLOCKERS.DESKTOP)
  if (!webview2Available) blockers.push(BLOCKERS.WEBVIEW2)
  if (!canonicalProfileVerified) blockers.push(BLOCKERS.PROFILE)
  if (!installerScopeVerified) blockers.push(BLOCKERS.INSTALLER_SCOPE)
  if (!registryScopeVerified) blockers.push(BLOCKERS.REGISTRY_SCOPE)
  if (!disposableEnvironment) blockers.push(BLOCKERS.DISPOSABLE)
  if (problems.length > 0) blockers.push(BLOCKERS.EVIDENCE)

  return {
    schemaVersion: 1,
    sourceCommit: text(input?.sourceCommit),
    runnerIdentity,
    isolationMode,
    runnerSid,
    testUserSid,
    desktopAvailable,
    webview2Available,
    canonicalProfileVerified,
    installerScopeVerified,
    registryScopeVerified,
    profileRoot,
    profileCanonicalPath,
    installationRoot,
    vaultLocation,
    disposableEnvironment,
    isolationReasonCode: text(isolation.reasonCode),
    safeToInstall: blockers.length === 0,
    blockers: [...new Set(blockers)],
    evidenceProblems: problems,
    action: 'read-only preflight; no install, delete, or profile write',
  }
}

function parseArgs(argv) {
  const flags = {}
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) continue
    const next = argv[index + 1]
    if (next === undefined || next.startsWith('--')) flags[token.slice(2)] = true
    else {
      flags[token.slice(2)] = next
      index += 1
    }
  }
  return flags
}

function readJson(file, label) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`${label} is not readable JSON: ${error.message}`)
  }
}

function main() {
  const flags = parseArgs(process.argv.slice(2))
  if (!text(flags.isolation) || !text(flags.environment) || !text(flags.out)) {
    console.error(
      'usage: windows-environment-preflight.mjs --isolation <json> --environment <json> --out <json>',
    )
    process.exit(2)
  }
  let report
  try {
    report = buildWindowsEnvironmentPreflight({
      sourceCommit: flags['source-commit'],
      isolation: readJson(flags.isolation, 'isolation report'),
      environment: readJson(flags.environment, 'environment evidence'),
    })
  } catch (error) {
    console.error(error.message)
    process.exit(2)
  }
  writeFileSync(flags.out, `${JSON.stringify(report, null, 2)}\n`)
  console.log(JSON.stringify(report))
  process.exit(report.safeToInstall ? 0 : 1)
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isDirectRun) main()
