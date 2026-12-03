<#
.SYNOPSIS
  Assemble the Phase VI Windows release-qualification environment report.

.DESCRIPTION
  Wraps the existing read-only profile-isolation check, adds the facts an install
  qualification needs (interactive desktop, WebView2, canonical profile, declared
  installer/registry scopes), and delegates the decision to
  windows-environment-preflight.mjs. It never installs or deletes anything.

  Exit codes: 0 safeToInstall=true, 1 blocked, 2 malformed invocation or unsafe output.
#>
param(
  [string]$OutFile = "",
  [string]$ExpectedSid = "",
  [string]$RunnerSid = "",
  [ValidateSet("dedicated-user", "disposable-vm")]
  [string]$Mode = "dedicated-user",
  [string]$TestRoot = "",
  [ValidateSet("per-user", "per-machine")]
  [string]$InstallerScope = "per-user",
  [ValidateSet("current-user", "machine")]
  [string]$RegistryScope = "current-user",
  [string]$Identifier = "com.baicie.termius",
  [string]$SourceCommit = ""
)

$ErrorActionPreference = "Stop"

function Test-UnderPath {
  param([string]$Child, [string]$Parent)
  if ([string]::IsNullOrWhiteSpace($Child) -or [string]::IsNullOrWhiteSpace($Parent)) {
    return $false
  }
  $c = [System.IO.Path]::GetFullPath($Child).TrimEnd('\').ToLowerInvariant()
  $p = [System.IO.Path]::GetFullPath($Parent).TrimEnd('\').ToLowerInvariant()
  return $c -eq $p -or $c.StartsWith($p + '\')
}

$tempRoot = if ([string]::IsNullOrWhiteSpace($env:RUNNER_TEMP)) {
  [System.IO.Path]::GetTempPath()
} else {
  $env:RUNNER_TEMP
}
$runId = [Guid]::NewGuid().ToString("N")
$isolationFile = Join-Path $tempRoot ("windows-isolation-" + $runId + ".json")
$environmentFile = Join-Path $tempRoot ("windows-environment-" + $runId + ".json")

$userProfile = [Environment]::GetFolderPath("UserProfile")
$roaming = [Environment]::GetFolderPath("ApplicationData")
$local = [Environment]::GetFolderPath("LocalApplicationData")
if ([string]::IsNullOrWhiteSpace($TestRoot)) { $TestRoot = $userProfile }
if ([string]::IsNullOrWhiteSpace($OutFile)) {
  $OutFile = Join-Path $tempRoot "windows-environment-preflight.json"
}
if (Test-UnderPath $OutFile $TestRoot) {
  Write-Error "REFUSED_UNSAFE_OUTFILE: OutFile must not be inside the profile under test."
  exit 2
}
if ([string]::IsNullOrWhiteSpace($SourceCommit)) {
  $SourceCommit = [string]$env:GITHUB_SHA
}
if ([string]::IsNullOrWhiteSpace($SourceCommit)) {
  Write-Error "source commit is required (pass -SourceCommit or set GITHUB_SHA)."
  exit 2
}

$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$testUserSid = $identity.User.Value.ToString()
if ([string]::IsNullOrWhiteSpace($ExpectedSid)) {
  Write-Error "ExpectedSid is required; a shared or unknown profile must not be treated as disposable."
  exit 2
}

$isolationScript = Join-Path $PSScriptRoot "windows-isolation-check.ps1"
& pwsh -NoProfile -File $isolationScript `
  -ExpectedSid $ExpectedSid -RunnerSid $RunnerSid -Mode $Mode `
  -TestRoot $TestRoot -Identifier $Identifier -OutFile $isolationFile
if (-not (Test-Path -LiteralPath $isolationFile)) {
  [ordered]@{
    isolated = $false
    classification = "REFUSED"
    reasonCode = "REFUSED_EVIDENCE_INCOMPLETE"
  } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $isolationFile -Encoding utf8
}

$sessionId = (Get-Process -Id $PID).SessionId
$explorer = Get-Process explorer -ErrorAction SilentlyContinue
$desktopAvailable = [Environment]::UserInteractive -and $sessionId -ne 0 -and $null -ne $explorer

$webviewKeys = @(
  "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
  "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
  "HKCU:\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
)
$webview2Available = $false
foreach ($key in $webviewKeys) {
  if (Test-Path $key) {
    $webview2Available = $true
    break
  }
}

$runnerIdentity = ""
try {
  $runnerIdentity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
} catch {
  $runnerIdentity = [string]$env:USERNAME
}

$disposableEnvironment =
  $Mode -eq "disposable-vm" -or
  (-not [string]::IsNullOrWhiteSpace($RunnerSid) -and $RunnerSid -ne $testUserSid)

$environment = [ordered]@{
  runnerIdentity = $runnerIdentity
  runnerSid = $RunnerSid
  testUserSid = $testUserSid
  isolationMode = $Mode
  profileRoot = $userProfile
  profileCanonicalPath = [System.IO.Path]::GetFullPath($TestRoot)
  installerScope = $InstallerScope
  registryScope = $RegistryScope
  installationRoot = Join-Path $local "Termius"
  vaultLocation = Join-Path $roaming "terminal"
  desktopAvailable = $desktopAvailable
  desktopSessionId = $sessionId
  webview2Available = $webview2Available
  disposableEnvironment = $disposableEnvironment
}
$environment | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $environmentFile -Encoding utf8

$classifier = Join-Path $PSScriptRoot "windows-environment-preflight.mjs"
& node $classifier --isolation $isolationFile --environment $environmentFile `
  --out $OutFile --source-commit $SourceCommit
$exitCode = $LASTEXITCODE

Remove-Item -LiteralPath $isolationFile -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $environmentFile -Force -ErrorAction SilentlyContinue
exit $exitCode
